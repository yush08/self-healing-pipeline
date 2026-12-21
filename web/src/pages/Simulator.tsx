import { useEffect, useRef, useState } from "react";
import precomputedData from "../data/precomputed.json";
import type { SimResult } from "../lib/types";
import { runLive, useEngine } from "../engine/engine";
import { OutcomeBadge } from "../components/OutcomeBadge";
import { RevenueChart } from "../components/RevenueChart";
import { SampleRows } from "../components/SampleRows";
import { DecisionPanel, Violations } from "../components/DecisionPanel";
import { IncidentReport } from "../components/IncidentReport";
import { compactInr, OUTCOME } from "../lib/format";

const PRECOMPUTED = precomputedData as unknown as SimResult[];
const BY_NAME = new Map(PRECOMPUTED.map((r) => [r.scenario, r]));
const SEEDS = [1, 2, 3, 4, 5];
const HEALERS = [
  { id: "rules", label: "Rules + gate" },
  { id: "naive", label: "Naive fix" },
  { id: "none", label: "Contracts only" },
];
const isDefault = (seed: number, healer: string) => seed === 1 && healer === "rules";

type Tone = "ok" | "warn" | "bad" | "muted" | "info";
const TONE_HEX: Record<Tone, string> = { ok: "#3ecf8e", warn: "#e3b341", bad: "#ff6b6b", muted: "#6a6a72", info: "#5aa2ff" };

// ---- graph geometry (design space 860 x 470) ----
type NodeId = "orders" | "csv" | "fx" | "contract" | "healer" | "gate" | "warehouse" | "dashboards" | "quarantine";
const NODE_POS: Record<NodeId, { cx: number; cy: number }> = {
  orders: { cx: 96, cy: 64 }, csv: { cx: 96, cy: 168 }, fx: { cx: 96, cy: 272 },
  contract: { cx: 322, cy: 168 },
  warehouse: { cx: 566, cy: 92 }, dashboards: { cx: 770, cy: 92 },
  healer: { cx: 322, cy: 372 }, gate: { cx: 566, cy: 372 }, quarantine: { cx: 772, cy: 372 },
};
const TW = 162, TH = 56; // tile size
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

type Graph = {
  tones: Record<NodeId, Tone>;
  meta: Record<NodeId, string>;
  edges: { from: NodeId; to: NodeId; tone: Tone; active: boolean; dashed?: boolean }[];
  packet: { x: number; y: number; tone: Tone } | null;
  glow: NodeId;
  brokenSource: NodeId;
};

function deriveGraph(r: SimResult): Graph {
  const hasViol = r.violations.length > 0;
  const loaded = r.loaded;
  const wrongFix = r.outcome === "WRONG_FIX";
  const escalated = !loaded;
  const d = r.decision;
  const src: NodeId = r.source.includes("fx") ? "fx" : r.source.includes("cust") || r.source.includes("csv") ? "csv" : "orders";

  const tones: Record<NodeId, Tone> = {
    orders: "muted", csv: "muted", fx: "muted",
    contract: hasViol ? "warn" : "ok",
    healer: !d ? "muted" : d.action === "heal" ? "ok" : "warn",
    gate: loaded && hasViol ? "ok" : wrongFix ? "bad" : escalated && d && d.action === "heal" ? "bad" : "muted",
    warehouse: loaded ? (wrongFix ? "bad" : "ok") : "muted",
    dashboards: loaded ? "ok" : "muted",
    quarantine: escalated ? "bad" : "muted",
  };
  if (hasViol) tones[src] = "warn";

  const meta: Record<NodeId, string> = {
    orders: "orders.json", csv: "customers.csv", fx: "fx_rates.csv",
    contract: hasViol ? `${r.violations.length} violation${r.violations.length > 1 ? "s" : ""}` : "no errors",
    healer: !d ? "idle" : d.action === "heal" ? `${d.healer} · ${(d.confidence * 100).toFixed(0)}%` : `${d.healer} · no fix`,
    gate: loaded && hasViol ? "passed" : wrongFix ? "bypassed" : escalated && d && d.action === "heal" ? "blocked" : "—",
    warehouse: loaded ? compactInr(r.chart.chaos.chosen.revenue) : "no load",
    dashboards: loaded ? "live" : "stale",
    quarantine: escalated ? "paged on-call" : "idle",
  };

  const edges: Graph["edges"] = [
    { from: "orders", to: "contract", tone: src === "orders" && hasViol ? "warn" : "muted", active: true },
    { from: "csv", to: "contract", tone: src === "csv" ? (hasViol ? "warn" : "muted") : "muted", active: true },
    { from: "fx", to: "contract", tone: src === "fx" ? (hasViol ? "warn" : "muted") : "muted", active: true },
    { from: "contract", to: "warehouse", tone: !hasViol && loaded ? "ok" : "muted", active: !hasViol && loaded, dashed: false },
    { from: "warehouse", to: "dashboards", tone: loaded ? "ok" : "muted", active: loaded },
    { from: "contract", to: "healer", tone: hasViol ? "warn" : "muted", active: hasViol },
    { from: "healer", to: "gate", tone: d && d.action === "heal" ? "ok" : "muted", active: hasViol && !!d },
    { from: "gate", to: "warehouse", tone: loaded && hasViol ? "ok" : "muted", active: loaded && hasViol, dashed: true },
    { from: "gate", to: "quarantine", tone: escalated ? "bad" : "muted", active: escalated },
  ];

  const glow: NodeId = loaded ? "warehouse" : "quarantine";
  // packet near the terminal node, on its incoming active edge
  let pe: { from: NodeId; to: NodeId };
  if (escalated) pe = { from: "gate", to: "quarantine" };
  else if (hasViol) pe = { from: "gate", to: "warehouse" };
  else pe = { from: "contract", to: "warehouse" };
  const A = NODE_POS[pe.from], B = NODE_POS[pe.to];
  const packet = { x: lerp(A.cx, B.cx, 0.62), y: lerp(A.cy, B.cy, 0.62), tone: (escalated || wrongFix ? "bad" : "ok") as Tone };

  return { tones, meta, edges, packet, glow, brokenSource: src };
}

// ---- SVG node glyphs ----
function Glyph({ type, x, y, color }: { type: NodeId; x: number; y: number; color: string }) {
  const c = { stroke: color, fill: "none", strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const g = (children: React.ReactNode) => <g transform={`translate(${x},${y})`}>{children}</g>;
  if (type === "orders" || type === "csv" || type === "fx")
    return g(<><rect x="1" y="0" width="14" height="18" rx="2" {...c} /><path d="M4 5h8M4 9h8M4 13h5" {...c} /></>);
  if (type === "contract")
    return g(<><path d="M8 0l7 3v6c0 5-4 7-7 9-3-2-7-4-7-9V3z" {...c} /><path d="M5 9l2.2 2.2L11 7" {...c} /></>);
  if (type === "healer")
    return g(<><path d="M8 1v5M8 12v5M1 8.5h5M12 8.5h4" {...c} /><circle cx="8.5" cy="8.5" r="2.4" {...c} /></>);
  if (type === "gate")
    return g(<><path d="M0 1h16l-6 7v8l-4-2V8z" {...c} /></>);
  if (type === "warehouse")
    return g(<><ellipse cx="8" cy="3.5" rx="7" ry="2.6" {...c} /><path d="M1 3.5v10c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6v-10" {...c} /><path d="M1 9c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6" {...c} /></>);
  if (type === "dashboards")
    return g(<><rect x="0" y="1" width="16" height="13" rx="1.6" {...c} /><path d="M3 11V8M7 11V5M11 11V7" {...c} /></>);
  // quarantine
  return g(<><path d="M8 1l7 13H1z" {...c} /><path d="M8 6v4" {...c} /><circle cx="8" cy="12" r=".6" fill={color} /></>);
}

function SvgNode({ id, g, onSelect, selected }: { id: NodeId; g: Graph; onSelect: (id: NodeId) => void; selected: boolean }) {
  const { cx, cy } = NODE_POS[id];
  const tone = g.tones[id];
  const ringColor = selected ? TONE_HEX.info : tone === "muted" ? "rgba(255,255,255,0.08)" : TONE_HEX[tone];
  const glowing = g.glow === id && tone !== "muted";
  const left = cx - TW / 2, top = cy - TH / 2;
  const label: Record<NodeId, string> = {
    orders: "Orders API", csv: "Customer CSV", fx: "FX feed", contract: "Data contract",
    healer: "Healer", gate: "Safety gate", warehouse: "Warehouse", dashboards: "Dashboards", quarantine: "Quarantine",
  };
  return (
    <g onClick={() => onSelect(id)} style={{ cursor: "pointer" }} filter={glowing ? "url(#nodeglow)" : undefined}>
      <rect x={left} y={top} width={TW} height={TH} rx={12} fill="#1b1b1f" stroke={ringColor} strokeWidth={selected || glowing ? 2 : 1.25} />
      <rect x={left + 11} y={cy - 15} width={30} height={30} rx={8} fill="#232327" stroke="rgba(255,255,255,0.06)" />
      <Glyph type={id} x={left + 18} y={cy - 9} color={tone === "muted" ? "#9a9aa2" : TONE_HEX[tone]} />
      <text x={left + 50} y={cy - 3} fontSize={14} fontWeight={600} fill="#ededed">{label[id]}</text>
      <text x={left + 50} y={cy + 14} fontSize={11} fill="#8b8b92" fontFamily="Geist Mono, monospace">{g.meta[id]}</text>
    </g>
  );
}

function edgePath(from: NodeId, to: NodeId): string {
  const A = NODE_POS[from], B = NODE_POS[to];
  // orthogonal-ish connectors with small curve; simple straight for diagonal source lines
  if (from === "contract" && to === "healer") return `M${A.cx} ${A.cy + TH / 2} L${A.cx} ${B.cy - TH / 2}`;
  if (from === "gate" && to === "warehouse") return `M${A.cx} ${A.cy - TH / 2} L${A.cx} ${B.cy + TH / 2}`;
  // horizontal pairs
  if (A.cy === B.cy) return `M${A.cx + TW / 2} ${A.cy} L${B.cx - TW / 2} ${B.cy}`;
  // diagonal (source -> contract, contract -> warehouse, gate -> quarantine)
  return `M${A.cx + TW / 2} ${A.cy} L${B.cx - TW / 2} ${B.cy}`;
}

function PipelineCanvas({ g, selected, onSelect }: { g: Graph; selected: NodeId | null; onSelect: (id: NodeId) => void }) {
  const order: NodeId[] = ["orders", "csv", "fx", "contract", "warehouse", "dashboards", "healer", "gate", "quarantine"];
  return (
    <svg viewBox="0 0 860 470" className="h-full w-full" role="img" aria-label="Pipeline graph: sources into a data contract, then healer and safety gate, loading to the warehouse and dashboards, or routing to quarantine.">
      <defs>
        <filter id="nodeglow" x="-40%" y="-40%" width="180%" height="180%">
          <feDropShadow dx="0" dy="0" stdDeviation="7" floodColor={g.glow === "quarantine" ? TONE_HEX.bad : TONE_HEX.ok} floodOpacity="0.5" />
        </filter>
        <filter id="pktglow" x="-120%" y="-120%" width="340%" height="340%">
          <feDropShadow dx="0" dy="0" stdDeviation="5" floodColor={g.packet?.tone === "bad" ? TONE_HEX.bad : TONE_HEX.ok} floodOpacity="0.9" />
        </filter>
      </defs>
      {/* edges */}
      {g.edges.map((e, i) => (
        <path key={i} d={edgePath(e.from, e.to)} fill="none"
          stroke={e.active ? TONE_HEX[e.tone] : "rgba(255,255,255,0.09)"}
          strokeWidth={e.active ? 1.6 : 1.2} strokeDasharray={e.dashed ? "5 4" : undefined}
          opacity={e.active ? 0.9 : 0.5} />
      ))}
      {/* packet */}
      {g.packet && (
        <circle cx={g.packet.x} cy={g.packet.y} r={5.5} fill={g.packet.tone === "bad" ? TONE_HEX.bad : TONE_HEX.ok} filter="url(#pktglow)" />
      )}
      {/* nodes */}
      {order.map((id) => <SvgNode key={id} id={id} g={g} selected={selected === id} onSelect={onSelect} />)}
    </svg>
  );
}

// mobile vertical node list
function NodeList({ g }: { g: Graph }) {
  const order: NodeId[] = ["orders", "csv", "fx", "contract", "healer", "gate", "warehouse", "dashboards", "quarantine"];
  const label: Record<NodeId, string> = { orders: "Orders API", csv: "Customer CSV", fx: "FX feed", contract: "Data contract", healer: "Healer", gate: "Safety gate", warehouse: "Warehouse", dashboards: "Dashboards", quarantine: "Quarantine" };
  return (
    <ol className="relative space-y-2">
      {order.map((id, i) => {
        const tone = g.tones[id];
        return (
          <li key={id} className="relative flex items-center gap-3">
            {i < order.length - 1 && <span className="absolute left-[18px] top-9 h-[calc(100%-4px)] w-px bg-border" aria-hidden />}
            <span className="relative z-[1] grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-border bg-panel2"
              style={{ boxShadow: g.glow === id && tone !== "muted" ? `0 0 0 1px ${TONE_HEX[tone]}, 0 0 14px ${TONE_HEX[tone]}66` : undefined }}>
              <svg viewBox="0 0 16 18" width="16" height="16"><Glyph type={id} x={0} y={0} color={tone === "muted" ? "#9a9aa2" : TONE_HEX[tone]} /></svg>
            </span>
            <div className="min-w-0 flex-1 rounded-lg border border-border bg-panel2 px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-ink">{label[id]}</span>
                <span className="meta" style={{ color: tone === "muted" ? undefined : TONE_HEX[tone] }}>{g.meta[id]}</span>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// ---- event list from real data ----
type Ev = { t: string; stage: string; event: string; tone: Tone };
function buildEvents(r: SimResult): Ev[] {
  const evs: Ev[] = [{ t: "0.00", stage: "Ingest", event: `${r.source} delivered · ${r.chart.chaos.delivered ?? 0} rows`, tone: "muted" }];
  r.violations.forEach((v, i) => evs.push({ t: `0.1${i}`, stage: "Contract", event: `${v.code}${v.column ? " · " + v.column : ""}`, tone: "warn" }));
  if (r.violations.length === 0) evs.push({ t: "0.10", stage: "Contract", event: "all checks passed", tone: "ok" });
  const d = r.decision;
  if (d) {
    d.steps.forEach((s, i) => evs.push({ t: `0.2${i}`, stage: "Healer", event: s, tone: "muted" }));
    if (d.action === "heal") {
      const passed = r.loaded && d.healer !== "naive";
      evs.push({ t: "0.30", stage: "Gate", event: passed ? "verified — contract clean, rows & baselines OK" : d.healer === "naive" ? "bypassed — fix trusted blindly" : d.gate_failures[0] || "blocked", tone: passed ? "ok" : "bad" });
    } else {
      // Don't repeat the root cause when a step already states it (e.g. "escalated: no safe playbook…").
      const rc = d.root_cause || "escalated to a human";
      if (!d.steps.some((s) => s.includes(rc))) evs.push({ t: "0.30", stage: "Healer", event: rc, tone: "warn" });
    }
  }
  const oTone = (OUTCOME[r.outcome]?.tone ?? "warn") as Tone;
  evs.push({ t: "0.40", stage: "Outcome", event: OUTCOME[r.outcome]?.label ?? r.outcome, tone: oTone });
  return evs;
}

function ScenarioSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const fix = PRECOMPUTED.filter((r) => r.expected !== "escalate");
  const stop = PRECOMPUTED.filter((r) => r.expected === "escalate");
  const opt = (r: SimResult) => <option key={r.scenario} value={r.scenario}>{r.description}{r.heldout ? " — held-out" : ""}</option>;
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}
      className="w-full rounded-lg border border-border bg-panel2 px-3 py-2.5 text-sm text-ink">
      <optgroup label="Should fix — format drift">{fix.map(opt)}</optgroup>
      <optgroup label="Should stop — bad content">{stop.map(opt)}</optgroup>
    </select>
  );
}

// Docked outcome summary — always visible at the top of the Simulation panel, so the lit-up
// pipeline reads first. Carries the real numbers for both healed and held-for-review runs.
function OutcomeDock({ r }: { r: SimResult }) {
  const c = r.chart.chaos;
  const stopped = !r.loaded;
  const rows: [string, string][] = stopped
    ? [
        ["This pipeline", "0 rows · paged on-call"],
        ["Naive fix", c.naive.loaded ? `${c.naive.rows} rows · unverified` : "0 rows"],
        ["Confidence", "n/a: no safe fix"],
      ]
    : [
        ["Revenue loaded", compactInr(c.chosen.revenue)],
        ["Ground truth", compactInr(c.truth.revenue)],
        ["Confidence", r.decision ? `${(r.decision.confidence * 100).toFixed(0)}%` : "—"],
      ];
  return (
    <div className="panel-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <OutcomeBadge outcome={r.outcome} />
        <span className="meta-key">{stopped ? "held for review" : "loaded"}</span>
      </div>
      <p className="mt-1.5 text-xs text-muted">{r.description}</p>
      <dl className="mt-2 space-y-1">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-center justify-between gap-2 text-xs">
            <dt className="shrink-0 text-muted">{k}</dt><dd className="mono ml-2 text-right text-ink">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// Compact banner shown ONLY after a live run. Pinned to the top strip so it never covers the
// Contract / Healer / Gate nodes (which sit mid- and lower-canvas).
function LiveResult({ r, onClose }: { r: SimResult; onClose: () => void }) {
  const tone = (OUTCOME[r.outcome]?.tone ?? "warn") as Tone;
  const ok = tone === "ok";
  return (
    <div className="pointer-events-none absolute inset-x-3 top-3 z-30 flex justify-center">
      <div className="pointer-events-auto panel flex w-full max-w-md items-center gap-3 p-3" role="dialog" aria-label="Live run result">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-bold" style={{ background: TONE_HEX[tone], color: "#0e0e10" }}>{ok ? "✓" : tone === "warn" ? "!" : "✕"}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2"><OutcomeBadge outcome={r.outcome} /><span className="meta-key">ran live</span></div>
          <p className="mt-0.5 truncate text-xs text-muted">{r.description}</p>
        </div>
        <button className="shrink-0 text-muted hover:text-ink" aria-label="Dismiss" onClick={onClose}>✕</button>
      </div>
    </div>
  );
}

export function Simulator() {
  const engine = useEngine();
  const [scenario, setScenario] = useState(PRECOMPUTED[0].scenario);
  const [seed, setSeed] = useState(1);
  const [healer, setHealer] = useState("rules");
  const [result, setResult] = useState<SimResult>(PRECOMPUTED[0]);
  const [source, setSource] = useState<"precomputed" | "live">("precomputed");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<NodeId | null>(null);
  const [showResult, setShowResult] = useState(false);
  const [tab, setTab] = useState<"chart" | "diff" | "decision">("chart");
  const runSeq = useRef(0);

  const meta = BY_NAME.get(scenario)!;

  async function run(scn: string, sd: number, hl: string, force = false) {
    if (!force && isDefault(sd, hl)) {
      setResult(BY_NAME.get(scn)!); setSource("precomputed"); setError(null); setShowResult(false);
      return;
    }
    const seq = ++runSeq.current;
    setRunning(true); setError(null);
    try {
      const r = await runLive(scn, sd, hl);
      if (seq === runSeq.current) { setResult(r); setSource("live"); setShowResult(true); }
    } catch (e: any) {
      if (seq === runSeq.current) setError(String(e?.message || e));
    } finally {
      if (seq === runSeq.current) setRunning(false);
    }
  }
  useEffect(() => { run(scenario, seed, healer); /* eslint-disable-next-line */ }, [scenario, seed, healer]);

  const g = deriveGraph(result);
  const events = buildEvents(result);
  const chaos = result.chart.chaos;
  const stopped = !result.loaded;
  const expectedLabel = meta.expected === "escalate" ? "should stop" : meta.expected === "heal" ? "should fix" : "harmless";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Simulator</h1>
          <p className="mt-0.5 text-sm text-muted">A network simulator for a data pipeline — inject a breakage and watch the run.</p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className={`pill ${meta.expected === "escalate" ? "pill-warn" : "pill-ok"}`}>{expectedLabel}</span>
          {meta.heldout && <span className="pill pill-info">held-out</span>}
          <span className={`pill ${source === "live" ? "pill-info" : ""}`}>{running ? "running live…" : source === "live" ? "ran live in your browser" : "precomputed · seed 1"}</span>
        </div>
      </div>

      {error && <div className="panel p-4 text-sm" style={{ color: TONE_HEX.bad }}>Live run failed: {error}</div>}

      <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
        {/* left column: canvas (grows to balance the panel) then summary cards, never overlapping the graph */}
        <div className="order-2 flex flex-col gap-3 xl:order-1">
          <div className="relative flex-1 min-h-[420px] overflow-hidden rounded-xl border border-border grid-canvas">
          {running && engine.stage !== "ready" && (
            <div className="absolute inset-x-0 top-0 z-10 border-b border-border bg-bg/80 px-3 py-2 text-xs text-muted backdrop-blur">
              Starting the Python engine… {engine.pct}% — {engine.text}
            </div>
          )}
          {/* desktop graph */}
          <div className="hidden h-full min-h-[440px] lg:block">
            <PipelineCanvas g={g} selected={selected} onSelect={(id) => setSelected((s) => (s === id ? null : id))} />
          </div>
          {/* mobile list */}
          <div className="p-3 lg:hidden"><NodeList g={g} /></div>

            {source === "live" && showResult && !running && <LiveResult r={result} onClose={() => setShowResult(false)} />}
          </div>

          {/* summary cards — below the canvas, so they never overlap the graph or truncate the patch */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="panel-2 p-3">
              <div className="meta-key">Contract violations</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums" style={{ color: result.violations.length ? TONE_HEX.warn : TONE_HEX.ok }}>{result.violations.length}</div>
            </div>
            <div className="panel-2 min-w-0 p-3">
              <div className="meta-key">Patch applied</div>
              <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-snug text-ink/90">{result.patch_yaml?.trim() || "— none (escalated)"}</pre>
            </div>
            <div className="panel-2 p-3">
              <div className="meta-key">{stopped ? "Published" : "Revenue loaded"}</div>
              {stopped ? (
                <>
                  <div className="mt-1 flex items-baseline gap-2 text-sm">
                    <span className="mono" style={{ color: TONE_HEX.muted }}>0 rows</span>
                    <span className="text-muted">· on-call paged</span>
                  </div>
                  <div className="flex items-baseline gap-2 text-sm">
                    <span className="mono" style={{ color: TONE_HEX.bad }}>{chaos.naive.loaded ? chaos.naive.rows : 0} rows</span>
                    <span className="text-muted">naive · unverified</span>
                  </div>
                </>
              ) : (
                <>
                  <div className="mt-1 flex items-baseline gap-2 text-sm">
                    <span className="mono" style={{ color: TONE_HEX.info }}>{compactInr(chaos.truth.revenue)}</span>
                    <span className="text-muted">truth</span>
                  </div>
                  <div className="flex items-baseline gap-2 text-sm">
                    <span className="mono" style={{ color: g.tones.warehouse === "bad" ? TONE_HEX.bad : TONE_HEX.ok }}>{compactInr(chaos.chosen.revenue)}</span>
                    <span className="text-muted">this · <span style={{ color: TONE_HEX.bad }}>{compactInr(chaos.naive.revenue)}</span> naive</span>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* simulation panel */}
        <aside className="panel order-1 flex flex-col p-4 xl:order-2">
          <OutcomeDock r={result} />

          <div className="mt-4 space-y-3">
            <label className="block space-y-1.5">
              <span className="meta-key">Breakage scenario</span>
              <ScenarioSelect value={scenario} onChange={setScenario} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1.5">
                <span className="meta-key">Seed</span>
                <select value={seed} onChange={(e) => setSeed(Number(e.target.value))} className="w-full rounded-lg border border-border bg-panel2 px-3 py-2 text-sm text-ink">
                  {SEEDS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <label className="block space-y-1.5">
                <span className="meta-key">Healer</span>
                <select value={healer} onChange={(e) => setHealer(e.target.value)} className="w-full rounded-lg border border-border bg-panel2 px-3 py-2 text-sm text-ink">
                  {HEALERS.map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}
                </select>
              </label>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-2">
            <button className="btn btn-primary ml-auto h-9" onClick={() => run(scenario, seed, healer, true)} disabled={running}>
              {running ? "Running…" : "Run live"}
            </button>
          </div>

          {/* event list */}
          <div className="mt-4 min-h-0 flex-1">
            <div className="meta-key mb-1.5">Event list</div>
            <div className="overflow-hidden rounded-lg border border-border">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-muted">
                    <th className="px-2.5 py-1.5 font-medium">t(s)</th>
                    <th className="px-2.5 py-1.5 font-medium">Stage</th>
                    <th className="px-2.5 py-1.5 font-medium">Event</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((e, i) => (
                    <tr key={i} className="border-b border-border/60 last:border-0 align-top">
                      <td className="whitespace-nowrap px-2.5 py-1.5 mono text-muted">{e.t}</td>
                      <td className="whitespace-nowrap px-2.5 py-1.5 text-ink/80">{e.stage}</td>
                      <td className="px-2.5 py-1.5 text-ink/90">
                        <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle" style={{ background: TONE_HEX[e.tone] }} />
                        {e.event}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </aside>
      </div>

      {/* details tabs — plain region so the inner charts/panels aren't cards-in-cards */}
      <section>
        <div className="flex gap-1 border-b border-border">
          {([["chart", "Revenue"], ["diff", "Data diff"], ["decision", "Decision & patch"]] as const).map(([id, lbl]) => (
            <button key={id} onClick={() => setTab(id)}
              className={`relative px-3 py-2.5 text-sm transition-colors ${tab === id ? "text-ink" : "text-muted hover:text-ink"}`}>
              {lbl}
              {tab === id && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-ink" />}
            </button>
          ))}
        </div>
        <div className="pt-4">
          {tab === "chart" && <RevenueChart r={result} />}
          {tab === "diff" && <SampleRows r={result} />}
          {tab === "decision" && (
            <div className="space-y-4">
              {result.violations.length > 0 && <Violations r={result} />}
              <DecisionPanel r={result} />
              {result.incident_md && (
                <details className="panel-2 p-4">
                  <summary className="cursor-pointer select-none text-sm font-semibold text-ink">Raw on-call incident report</summary>
                  <div className="mt-3"><IncidentReport md={result.incident_md} /></div>
                </details>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
