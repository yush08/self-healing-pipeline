import type { SimResult } from "../lib/types";

function Table({ rows, flagged, caption }: { rows: Record<string, string>[]; flagged: Set<string>; caption: string }) {
  const cols = rows.length ? Object.keys(rows[0]) : [];
  return (
    <div className="min-w-0 flex-1">
      <div className="mb-1 text-xs font-semibold text-muted">{caption}</div>
      <div className="overflow-x-auto rounded-md border border-border">
        {rows.length === 0 ? (
          <div className="p-3 text-xs text-muted">no file delivered</div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-panel2">
                {cols.map((c) => (
                  <th key={c} className={`whitespace-nowrap px-2 py-1.5 font-semibold ${flagged.has(c) ? "text-bad" : "text-muted"}`}>
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="tnum">
              {rows.map((row, i) => (
                <tr key={i} className="border-t border-border">
                  {cols.map((c) => (
                    <td key={c} className={`whitespace-nowrap px-2 py-1 ${flagged.has(c) ? "bg-bad/10 text-bad" : "text-ink"}`}>
                      {row[c]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export function SampleRows({ r }: { r: SimResult }) {
  const flagged = new Set(r.samples.flagged_columns);
  return (
    <div className="panel p-4">
      <h4 className="mb-3 text-sm font-semibold text-ink">
        Normal data vs what arrived <span className="font-normal text-muted">· {r.source}, {r.chart.chaos.day}</span>
      </h4>
      <div className="flex flex-col gap-4 lg:flex-row">
        <Table rows={r.samples.normal} flagged={new Set()} caption="Normal (ground truth)" />
        <Table rows={r.samples.arrived} flagged={flagged} caption="What arrived (broken fields in red)" />
      </div>
    </div>
  );
}
