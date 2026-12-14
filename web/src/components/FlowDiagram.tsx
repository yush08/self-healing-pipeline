// Hand-authored SVG of the pipeline. Scales cleanly from phone to desktop via viewBox.
export function FlowDiagram({ className = "" }: { className?: string }) {
  const box = { fill: "#0D1320", stroke: "#1E2A3C" };
  const Box = ({ x, y, w, h, title, sub }: { x: number; y: number; w: number; h: number; title: string; sub?: string }) => (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={8} fill={box.fill} stroke={box.stroke} />
      <text x={x + w / 2} y={sub ? y + h / 2 - 6 : y + h / 2 + 4} textAnchor="middle" fontSize="13" fontWeight="600" fill="#D6DEEA">{title}</text>
      {sub && <text x={x + w / 2} y={y + h / 2 + 12} textAnchor="middle" fontSize="10" fill="#8793A6">{sub}</text>}
    </g>
  );
  const edgeLabel = (x: number, y: number, t: string, color: string) => (
    <text x={x} y={y} textAnchor="middle" fontSize="10.5" fontWeight="600" fill={color}>{t}</text>
  );
  return (
    <svg viewBox="0 0 720 330" className={className} role="img"
      aria-label="Sources flow into a data-contract check. If it passes, data loads to the warehouse and dashboards. If it fails, a healer proposes a patch, a safety gate decides, and either the fix is applied or the day is quarantined and a human is alerted.">
      <defs>
        <marker id="ar" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
          <path d="M0,0 L6,3 L0,6 Z" fill="#5B6b82" />
        </marker>
        <marker id="arOk" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="#3FB97A" /></marker>
        <marker id="arBad" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="#F0555B" /></marker>
        <marker id="arWarn" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="#E3B341" /></marker>
      </defs>

      <Box x={14} y={44} w={120} h={66} title="Sources" sub="orders · CRM · FX" />
      <Box x={184} y={44} w={150} h={66} title="Data contract" sub="types·nulls·volume" />
      <Box x={388} y={44} w={140} h={66} title="Warehouse" sub="DuckDB star schema" />
      <Box x={566} y={44} w={116} h={66} title="Dashboards" />

      <Box x={184} y={196} w={150} h={66} title="Healer" sub="rule playbooks" />
      <Box x={388} y={196} w={140} h={66} title="Safety gate" sub="policy·dry run·rows" />
      <Box x={566} y={160} w={116} h={46} title="Apply patch" />
      <Box x={566} y={236} w={140} h={56} title="Quarantine" sub="+ alert a human" />

      {/* happy path */}
      <line x1={134} y1={77} x2={180} y2={77} stroke="#5B6b82" strokeWidth="1.5" markerEnd="url(#ar)" />
      <line x1={334} y1={77} x2={384} y2={77} stroke="#3FB97A" strokeWidth="1.5" markerEnd="url(#arOk)" />
      {edgeLabel(359, 68, "pass", "#3FB97A")}
      <line x1={528} y1={77} x2={562} y2={77} stroke="#5B6b82" strokeWidth="1.5" markerEnd="url(#ar)" />

      {/* fail -> healer */}
      <path d="M259,110 L259,196" fill="none" stroke="#E3B341" strokeWidth="1.5" markerEnd="url(#arWarn)" />
      {edgeLabel(276, 156, "fail", "#E3B341")}
      <line x1={334} y1={229} x2={384} y2={229} stroke="#5B6b82" strokeWidth="1.5" markerEnd="url(#ar)" />

      {/* gate -> safe / unsafe */}
      <path d="M528,210 L566,188" fill="none" stroke="#3FB97A" strokeWidth="1.5" markerEnd="url(#arOk)" />
      {edgeLabel(548, 190, "safe", "#3FB97A")}
      <path d="M528,248 L562,262" fill="none" stroke="#F0555B" strokeWidth="1.5" markerEnd="url(#arBad)" />
      {edgeLabel(548, 270, "unsafe", "#F0555B")}

      {/* applied patch replayed into the warehouse */}
      <path d="M624,160 L624,120 L458,120 L458,112" fill="none" stroke="#3FB97A" strokeWidth="1.3"
        strokeDasharray="4 3" markerEnd="url(#arOk)" />
      {edgeLabel(540, 114, "patch replayed", "#3FB97A")}
    </svg>
  );
}
