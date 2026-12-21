import type { SimResult } from "../lib/types";

function Table({ rows, highlight, missing, caption }: {
  rows: Record<string, string>[]; highlight: Set<string>; missing?: string[]; caption: React.ReactNode;
}) {
  const cols = rows.length ? Object.keys(rows[0]) : [];
  return (
    <div className="min-w-0 flex-1">
      <div className="mb-1.5 text-xs font-medium text-muted">{caption}</div>
      <div className="overflow-x-auto">
        {rows.length === 0 ? (
          <div className="rounded-md border border-border p-3 text-xs text-muted">no file delivered</div>
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border">
                {cols.map((c) => (
                  <th key={c} className={`whitespace-nowrap px-2 py-1.5 font-semibold ${highlight.has(c) ? "text-bad" : "text-muted"}`}>
                    {c}{highlight.has(c) && !missing?.includes(c) ? " ⚠" : ""}
                  </th>
                ))}
                {missing?.map((c) => (
                  <th key={c} className="whitespace-nowrap px-2 py-1.5 font-semibold text-warn">{c} (missing)</th>
                ))}
              </tr>
            </thead>
            <tbody className="tnum">
              {rows.map((row, i) => (
                <tr key={i} className="border-b border-border/50">
                  {cols.map((c) => (
                    <td key={c} className={`whitespace-nowrap px-2 py-1 ${highlight.has(c) ? "bg-bad/15 font-medium text-bad" : "text-ink"}`}>
                      {row[c]}
                    </td>
                  ))}
                  {missing?.map((c) => (
                    <td key={c} className="whitespace-nowrap px-2 py-1 text-center text-warn/70">—</td>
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
  const normalCols = r.samples.normal.length ? Object.keys(r.samples.normal[0]) : [];
  const arrivedCols = r.samples.arrived.length ? Object.keys(r.samples.arrived[0]) : [];

  // A rename shows up as a column present in one table but not the other; the pipeline's
  // flagged_columns only names the semantic field, so diff the headers too.
  const missingFromArrived = normalCols.filter((c) => !arrivedCols.includes(c));
  const addedInArrived = arrivedCols.filter((c) => !normalCols.includes(c));
  const arrivedHi = new Set([...r.samples.flagged_columns.filter((c) => arrivedCols.includes(c)), ...addedInArrived]);
  const normalHi = new Set(r.samples.flagged_columns.filter((c) => normalCols.includes(c)));

  return (
    <div className="space-y-3">
      {/* Stacked, not side-by-side: full width lets every column fit instead of clipping. */}
      <div className="flex flex-col gap-6">
        <Table rows={r.samples.normal} highlight={normalHi} caption="Normal delivery (ground truth)" />
        <Table rows={r.samples.arrived} highlight={arrivedHi} missing={missingFromArrived}
          caption={<>What arrived · <span className="text-bad">changed fields in red</span>{missingFromArrived.length ? <>, <span className="text-warn">missing in amber</span></> : null}</>} />
      </div>
      {missingFromArrived.length > 0 && addedInArrived.length > 0 && (
        <p className="text-xs text-muted">
          {missingFromArrived.map((c) => <code key={c} className="text-warn">{c}</code>)} renamed to {addedInArrived.map((c) => <code key={c} className="text-bad">{c}</code>)} — same data, new header.
        </p>
      )}
    </div>
  );
}
