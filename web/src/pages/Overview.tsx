import { FlowDiagram } from "../components/FlowDiagram";
import rulesRes from "@results/rules.json";
import naiveRes from "@results/naive.json";

const rules = rulesRes as any;
const naive = naiveRes as any;
const pct = (x: number) => `${Math.round(x * 100)}%`;

function Stat({ value, label, sub, tone }: { value: string; label: string; sub: string; tone: "ok" | "bad" }) {
  return (
    <div className="panel p-5">
      <div className={`tnum text-3xl font-bold ${tone === "ok" ? "text-ok" : "text-bad"}`}>{value}</div>
      <div className="mt-1 text-sm font-medium text-ink">{label}</div>
      <div className="mt-1 text-xs text-muted">{sub}</div>
    </div>
  );
}

export function Overview() {
  const s = rules.summary;
  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <h1 className="text-2xl font-bold text-ink sm:text-3xl">A data pipeline that repairs its own breakages — and knows when <span className="text-accent">not&nbsp;to</span>.</h1>
        <p className="max-w-3xl text-ink/90">
          Upstream data breaks constantly: a vendor renames a field, switches date formats, sends amounts in paise,
          or re-sends yesterday's file. Most teams either get paged at 3&nbsp;a.m. or "fix" it by coercing errors
          away — which keeps the job green while the dashboard goes quietly wrong. This project injects 28 realistic
          breakages into a live pipeline and measures three strategies against ground truth.
        </p>
        <div className="flex flex-wrap gap-2">
          <a href="#/simulator" className="btn btn-accent">Try the live simulator →</a>
          <a href="https://github.com/yush08/self-healing-pipeline" target="_blank" rel="noreferrer" className="btn">View the code</a>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-3">
        <Stat tone="bad" value={`${naive.summary.wrong_fixes} vs ${s.wrong_fixes}`}
          label="Wrong numbers loaded" sub={`the naive "make it green" fix silently corrupted ${naive.summary.wrong_fixes} of 84 runs; this pipeline, ${s.wrong_fixes}`} />
        <Stat tone="ok" value={pct(s.healed_rate)}
          label="Fixable breaks auto-healed" sub="format drift repaired with a reviewable patch, no human needed" />
        <Stat tone="ok" value={pct(s.escalation_precision)}
          label="Dangerous breaks stopped" sub="bad content quarantined and escalated instead of loaded" />
      </section>

      <section className="panel p-5">
        <h2 className="mb-4 text-lg font-semibold text-ink">How it works</h2>
        <FlowDiagram className="w-full" />
        <div className="mt-4 grid gap-3 text-sm text-ink/90 sm:grid-cols-2">
          <p><span className="font-semibold text-ink">Contracts catch silent breaks.</span> Each source declares its types, allowed values, null limits, and statistical baselines (daily volume, median). A silent switch to paise (×100) or a re-sent file fails the contract even though nothing crashes.</p>
          <p><span className="font-semibold text-ink">Healers propose, the gate decides.</span> A healer never writes code — it emits a small reviewable patch. No fix is applied unless it passes policy, a dry run against the full contract, and a row-count check. That's what makes letting even a small model touch production safe.</p>
        </div>
      </section>

      <section className="panel p-5 text-sm text-ink/90">
        <h2 className="mb-2 text-lg font-semibold text-ink">Everything here runs in your browser</h2>
        <p>
          The simulator and the "bring your own CSV" tools run the <em>real</em> Python pipeline compiled to
          WebAssembly (Pyodide). There is no server: your data never leaves your computer, and the results you see
          are produced by the same code the command-line tool and test suite use.
        </p>
      </section>
    </div>
  );
}
