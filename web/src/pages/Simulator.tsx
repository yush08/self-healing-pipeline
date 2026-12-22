import { useEffect, useRef, useState } from "react";
import precomputedData from "../data/precomputed.json";
import type { SimResult } from "../lib/types";
import { runLive, useEngine } from "../engine/engine";
import { OutcomeBadge } from "../components/OutcomeBadge";
import { RevenueChart } from "../components/RevenueChart";
import { SampleRows } from "../components/SampleRows";
import { DecisionPanel, Violations } from "../components/DecisionPanel";
import { IncidentReport } from "../components/IncidentReport";
import { deriveGraph, PipelineCanvas, NodeList, TONE_HEX, type NodeId, type Tone } from "../components/PipelineCanvas";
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
  const [playKey, setPlayKey] = useState(0);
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
  // replay the pipeline animation on load and whenever a new result lands
  useEffect(() => { setPlayKey((k) => k + 1); }, [result]);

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
            <PipelineCanvas g={g} selected={selected} onSelect={(id) => setSelected((s) => (s === id ? null : id))} playKey={playKey} />
          </div>
          {/* mobile list */}
          <div className="p-3 lg:hidden"><NodeList g={g} playKey={playKey} /></div>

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
          <div key={playKey} className="pk-dock"><OutcomeDock r={result} /></div>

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
            <button className="btn h-9" onClick={() => setPlayKey((k) => k + 1)} title="Replay the pipeline animation">Replay</button>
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
                    <tr key={i} className="border-b border-border/60 align-top transition-colors last:border-0 hover:bg-white/[0.03]">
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
              className={`relative px-3 py-2.5 text-sm transition-[color,transform] duration-150 active:scale-[.97] ${tab === id ? "text-ink" : "text-muted hover:text-ink"}`}>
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
