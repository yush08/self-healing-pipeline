// Hand-authored SVG of the pipeline. Scales cleanly from phone to desktop via viewBox.
export function FlowDiagram({ className = "" }: { className?: string }) {
  const box = { fill: "#0D1320", stroke: "#1E2A3C" };
  const Box = ({ x, y, w, h, title, sub }: { x: number; y: number; w: number; h: number; title: string; sub?: string }) => (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={9} fill={box.fill} stroke={box.stroke} />
      <text x={x + w / 2} y={sub ? y + h / 2 - 5 : y + h / 2 + 5} textAnchor="middle" fontSize="14" fontWeight="600" fill="#D6DEEA">{title}</text>
      {sub && <text x={x + w / 2} y={y + h / 2 + 13} textAnchor="middle" fontSize="11" fill="#8793A6">{sub}</text>}
    </g>
  );
  const edgeLabel = (x: number, y: number, t: string, color: string) => (
    <text x={x} y={y} textAnchor="middle" fontSize="11.5" fontWeight="600" fill={color}>{t}</text>
  );
  return (
    <svg viewBox="0 26 760 272" className={className} role="img"
      aria-label="Sources flow into a data-contract check. If it passes, data loads to the warehouse and dashboards. If it fails, a healer proposes a patch, a safety gate decides, and either the fix is applied and replayed into the warehouse, or the day is quarantined and a human is alerted.">
      <defs>
        <marker id="ar" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="#5B6b82" /></marker>
        <marker id="arOk" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="#3FB97A" /></marker>
        <marker id="arBad" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="#F0555B" /></marker>
        <marker id="arWarn" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="#E3B341" /></marker>
      </defs>

      {/* top row — happy path */}
      <Box x={12} y={40} w={118} h={60} title="Sources" sub="orders · CRM · FX" />
      <Box x={176} y={40} w={152} h={60} title="Data contract" sub="types · nulls · volume" />
      <Box x={384} y={40} w={140} h={60} title="Warehouse" sub="DuckDB star schema" />
      <Box x={574} y={40} w={118} h={60} title="Dashboards" />

      {/* bottom row — the repair path */}
      <Box x={176} y={196} w={152} h={60} title="Healer" sub="rule playbooks" />
      <Box x={384} y={196} w={140} h={60} title="Safety gate" sub="policy · dry run · rows" />
      <Box x={574} y={170} w={118} h={48} title="Apply patch" />
      <Box x={574} y={238} w={150} h={52} title="Quarantine" sub="+ alert a human" />

      {/* happy-path arrows */}
      <line x1={130} y1={70} x2={172} y2={70} stroke="#5B6b82" strokeWidth="1.5" markerEnd="url(#ar)" />
      <line x1={328} y1={70} x2={380} y2={70} stroke="#3FB97A" strokeWidth="1.5" markerEnd="url(#arOk)" />
      {edgeLabel(354, 60, "pass", "#3FB97A")}
      <line x1={524} y1={70} x2={570} y2={70} stroke="#5B6b82" strokeWidth="1.5" markerEnd="url(#ar)" />

      {/* fail → healer */}
      <path d="M252,100 L252,196" fill="none" stroke="#E3B341" strokeWidth="1.5" markerEnd="url(#arWarn)" />
      {edgeLabel(268, 152, "fail", "#E3B341")}
      <line x1={328} y1={226} x2={380} y2={226} stroke="#5B6b82" strokeWidth="1.5" markerEnd="url(#ar)" />

      {/* gate → safe / unsafe (labels sit clear of their arrowheads) */}
      <path d="M524,214 L570,198" fill="none" stroke="#3FB97A" strokeWidth="1.5" markerEnd="url(#arOk)" />
      {edgeLabel(540, 188, "safe", "#3FB97A")}
      <path d="M524,238 L570,258" fill="none" stroke="#F0555B" strokeWidth="1.5" markerEnd="url(#arBad)" />
      {edgeLabel(536, 236, "unsafe", "#F0555B")}

      {/* applied patch replayed into the warehouse */}
      <path d="M633,170 L633,128 L454,128 L454,102" fill="none" stroke="#3FB97A" strokeWidth="1.3"
        strokeDasharray="4 3" markerEnd="url(#arOk)" />
      {edgeLabel(545, 120, "patch replayed", "#3FB97A")}
    </svg>
  );
}
