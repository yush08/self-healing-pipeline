// The pipeline graph, shared by the Simulator (interactive), Overview (static) and How-it-works
// (annotated). deriveGraph turns one SimResult into node tones/metadata; the SVG and the mobile
// NodeList render it. Design space is 860 x 470.
import type { SimResult } from "../lib/types";
import { compactInr } from "../lib/format";

export type Tone = "ok" | "warn" | "bad" | "muted" | "info";
export const TONE_HEX: Record<Tone, string> = { ok: "#3ecf8e", warn: "#e3b341", bad: "#ff6b6b", muted: "#6a6a72", info: "#5aa2ff" };

export type NodeId = "orders" | "csv" | "fx" | "contract" | "healer" | "gate" | "warehouse" | "dashboards" | "quarantine";
const NODE_POS: Record<NodeId, { cx: number; cy: number }> = {
  orders: { cx: 96, cy: 64 }, csv: { cx: 96, cy: 168 }, fx: { cx: 96, cy: 272 },
  contract: { cx: 322, cy: 168 },
  warehouse: { cx: 566, cy: 92 }, dashboards: { cx: 770, cy: 92 },
  healer: { cx: 322, cy: 372 }, gate: { cx: 566, cy: 372 }, quarantine: { cx: 772, cy: 372 },
};
const TW = 162, TH = 56; // tile size
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const LABEL: Record<NodeId, string> = {
  orders: "Orders API", csv: "Customer CSV", fx: "FX feed", contract: "Data contract",
  healer: "Healer", gate: "Safety gate", warehouse: "Warehouse", dashboards: "Dashboards", quarantine: "Quarantine",
};

export type Graph = {
  tones: Record<NodeId, Tone>;
  meta: Record<NodeId, string>;
  edges: { from: NodeId; to: NodeId; tone: Tone; active: boolean; dashed?: boolean }[];
  packet: { x: number; y: number; tone: Tone } | null;
  route: NodeId[]; // ordered nodes the data packet travels through
  glow: NodeId;
  brokenSource: NodeId;
};

export function deriveGraph(r: SimResult): Graph {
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

  const route: NodeId[] = escalated
    ? [src, "contract", ...(d ? (["healer", "gate"] as NodeId[]) : []), "quarantine"]
    : hasViol
    ? [src, "contract", "healer", "gate", "warehouse", "dashboards"]
    : [src, "contract", "warehouse", "dashboards"];

  return { tones, meta, edges, packet, route, glow, brokenSource: src };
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

// Node metadata is mono 11px starting 50px into a 162px tile → ~15 chars fit. Clip the rest to
// "…" so no string can ever spill a node; the full value stays in a hover <title>.
const META_MAX = 15;
function MetaText({ x, y, text, color }: { x: number; y: number; text: string; color: string }) {
  const clipped = text.length > META_MAX ? text.slice(0, META_MAX - 1) + "…" : text;
  return (
    <text x={x} y={y} fontSize={11} fill={color} fontFamily="Geist Mono, monospace">
      {clipped}
      {clipped !== text && <title>{text}</title>}
    </text>
  );
}

function SvgNode({ id, g, onSelect, selected, animDelay }: { id: NodeId; g: Graph; onSelect?: (id: NodeId) => void; selected: boolean; animDelay: number }) {
  const { cx, cy } = NODE_POS[id];
  const tone = g.tones[id];
  const ringColor = selected ? TONE_HEX.info : tone === "muted" ? "rgba(255,255,255,0.08)" : TONE_HEX[tone];
  const glowing = g.glow === id && tone !== "muted";
  const left = cx - TW / 2, top = cy - TH / 2;
  return (
    <g className="pk-node pk-tile" style={{ animationDelay: `${animDelay}ms`, cursor: onSelect ? "pointer" : "default" }}
      onClick={onSelect ? () => onSelect(id) : undefined} filter={glowing ? "url(#nodeglow)" : undefined}>
      <rect x={left} y={top} width={TW} height={TH} rx={12} fill="#1b1b1f" stroke={ringColor} strokeWidth={selected || glowing ? 2 : 1.25} />
      <rect x={left + 11} y={cy - 15} width={30} height={30} rx={8} fill="#232327" stroke="rgba(255,255,255,0.06)" />
      <Glyph type={id} x={left + 18} y={cy - 9} color={tone === "muted" ? "#9a9aa2" : TONE_HEX[tone]} />
      <text x={left + 50} y={cy - 3} fontSize={14} fontWeight={600} fill="#ededed">{LABEL[id]}</text>
      <MetaText x={left + 50} y={cy + 14} text={g.meta[id]} color="#8b8b92" />
    </g>
  );
}

function edgePath(from: NodeId, to: NodeId): string {
  const A = NODE_POS[from], B = NODE_POS[to];
  if (from === "contract" && to === "healer") return `M${A.cx} ${A.cy + TH / 2} L${A.cx} ${B.cy - TH / 2}`;
  if (from === "gate" && to === "warehouse") return `M${A.cx} ${A.cy - TH / 2} L${A.cx} ${B.cy + TH / 2}`;
  if (A.cy === B.cy) return `M${A.cx + TW / 2} ${A.cy} L${B.cx - TW / 2} ${B.cy}`;
  return `M${A.cx + TW / 2} ${A.cy} L${B.cx - TW / 2} ${B.cy}`;
}

// --pk-dur in index.css: packet travels the whole route in this many ms (kept in sync here).
const PK_DUR = 1700;

export function PipelineCanvas({ g, selected = null, onSelect, playKey = 0 }: { g: Graph; selected?: NodeId | null; onSelect?: (id: NodeId) => void; playKey?: number }) {
  const order: NodeId[] = ["orders", "csv", "fx", "contract", "warehouse", "dashboards", "healer", "gate", "quarantine"];
  // the packet's motion path (centre-to-centre along the active route) and per-node arrival delay
  const routePts = g.route.map((id) => NODE_POS[id]);
  const routeD = routePts.map((p, i) => `${i ? "L" : "M"}${p.cx} ${p.cy}`).join(" ");
  const steps = Math.max(g.route.length - 1, 1);
  const delayFor = (id: NodeId) => (g.route.includes(id) ? (g.route.indexOf(id) / steps) * (PK_DUR - 360) : 0);
  const pktColor = g.packet?.tone === "bad" ? TONE_HEX.bad : TONE_HEX.ok;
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
      {g.edges.map((e, i) => (
        <path key={i} d={edgePath(e.from, e.to)} fill="none"
          stroke={e.active ? TONE_HEX[e.tone] : "rgba(255,255,255,0.09)"}
          strokeWidth={e.active ? 1.6 : 1.2} strokeDasharray={e.dashed ? "5 4" : undefined}
          opacity={e.active ? 0.9 : 0.5} />
      ))}
      {/* key=playKey restarts the CSS animations on load, each run and Replay */}
      <g key={playKey}>
        {g.route.length > 1 && (
          <g className="pk-packet" style={{ offsetPath: `path("${routeD}")` } as React.CSSProperties}>
            <circle r={5.5} fill={pktColor} filter="url(#pktglow)" />
          </g>
        )}
        {order.map((id) => <SvgNode key={id} id={id} g={g} selected={selected === id} onSelect={onSelect} animDelay={delayFor(id)} />)}
      </g>
    </svg>
  );
}

// mobile vertical node list
export function NodeList({ g, playKey = 0 }: { g: Graph; playKey?: number }) {
  const order: NodeId[] = ["orders", "csv", "fx", "contract", "healer", "gate", "warehouse", "dashboards", "quarantine"];
  return (
    <ol key={playKey} className="relative space-y-2">
      {order.map((id, i) => {
        const tone = g.tones[id];
        return (
          <li key={id} className="pk-node relative flex items-center gap-3" style={{ animationDelay: `${i * 45}ms` }}>
            {i < order.length - 1 && <span className="absolute left-[18px] top-9 h-[calc(100%-4px)] w-px bg-border" aria-hidden />}
            <span className="relative z-[1] grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-border bg-panel2"
              style={{ boxShadow: g.glow === id && tone !== "muted" ? `0 0 0 1px ${TONE_HEX[tone]}, 0 0 14px ${TONE_HEX[tone]}66` : undefined }}>
              <svg viewBox="0 0 16 18" width="16" height="16"><Glyph type={id} x={0} y={0} color={tone === "muted" ? "#9a9aa2" : TONE_HEX[tone]} /></svg>
            </span>
            <div className="min-w-0 flex-1 rounded-lg border border-border bg-panel2 px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-ink">{LABEL[id]}</span>
                <span className="meta max-w-[55%] truncate" title={g.meta[id]} style={{ color: tone === "muted" ? undefined : TONE_HEX[tone] }}>{g.meta[id]}</span>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
