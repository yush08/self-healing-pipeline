import type { SimResult } from "../lib/types";
import { IncidentReport } from "./IncidentReport";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{title}</div>
      {children}
    </div>
  );
}

export function Violations({ r }: { r: SimResult }) {
  return (
    <div className="panel p-4">
      <h3 className="mb-3 text-sm font-semibold text-ink">Contract violations found</h3>
      {r.violations.length === 0 ? (
        <p className="text-sm text-muted">No contract errors — the delivery passed every check.</p>
      ) : (
        <ul className="space-y-2">
          {r.violations.map((v, i) => (
            <li key={i} className="flex gap-2 text-sm">
              <code className="shrink-0 rounded bg-bad/10 px-1.5 py-0.5 text-xs font-semibold text-bad">{v.code}</code>
              <span className="text-ink/90">
                {v.column && <code className="text-accent">{v.column}</code>} {v.message}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function DecisionPanel({ r }: { r: SimResult }) {
  const d = r.decision;
  const gatePassed = r.loaded && d?.action === "heal";
  const trusted = d?.healer === "naive";
  return (
    <div className="panel space-y-4 p-4">
      <h3 className="text-sm font-semibold text-ink">Healer decision & safety gate</h3>
      {!d ? (
        <p className="text-sm text-muted">No healer ran{r.healer === "none" ? " (contracts only)" : ""} — nothing to decide.</p>
      ) : (
        <>
          <Section title="Decision">
            <p className="text-sm text-ink/90">
              <span className={d.action === "heal" ? "font-semibold text-ok" : "font-semibold text-warn"}>
                {d.action === "heal" ? "Proposed a fix" : "Escalated to a human"}
              </span>{" "}
              · {d.healer} · confidence {(d.confidence * 100).toFixed(0)}%
            </p>
            {d.root_cause && <p className="mt-1 text-sm text-muted">{d.root_cause}</p>}
          </Section>

          {d.steps.length > 0 && (
            <Section title="Investigation steps">
              <ol className="space-y-1 text-sm text-ink/90">
                {d.steps.map((s, i) => <li key={i} className="flex gap-2"><span className="text-muted tnum">{i + 1}.</span>{s}</li>)}
              </ol>
            </Section>
          )}

          <Section title="Verification gate">
            {trusted ? (
              <p className="text-sm text-bad">Bypassed — the naive baseline trusts its own fix (this is how it corrupts data).</p>
            ) : gatePassed ? (
              <p className="text-sm text-ok">Passed — contract clean on a dry run, row count preserved, within baselines. Fix applied.</p>
            ) : d.gate_failures.length > 0 ? (
              <ul className="space-y-1 text-sm text-bad">
                {d.gate_failures.map((g, i) => <li key={i}>✗ {g}</li>)}
              </ul>
            ) : (
              <p className="text-sm text-muted">Not reached — the healer escalated before proposing a fix.</p>
            )}
          </Section>

          {r.patch_yaml && (
            <Section title="Patch applied">
              <pre className="overflow-x-auto rounded-md border border-border bg-panel2 p-2 font-mono text-xs text-ink">{r.patch_yaml}</pre>
            </Section>
          )}
        </>
      )}
    </div>
  );
}

export function IncidentCard({ r }: { r: SimResult }) {
  if (!r.incident_md) return null;
  return (
    <div className="panel p-4">
      <h4 className="mb-3 text-sm font-semibold text-ink">Incident report <span className="font-normal text-muted">· what the on-call engineer sees</span></h4>
      <IncidentReport md={r.incident_md} />
    </div>
  );
}
