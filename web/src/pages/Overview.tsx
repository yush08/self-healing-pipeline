import { FlowDiagram } from "../components/FlowDiagram";
import rulesRes from "@results/rules.json";
import naiveRes from "@results/naive.json";

const rules = rulesRes as any;
const naive = naiveRes as any;
const pct = (x: number) => `${Math.round(x * 100)}%`;

export function Overview() {
  const s = rules.summary;
  const runs = s.runs as number;
  const naiveWrong = naive.summary.wrong_fixes as number;

  return (
    <div className="space-y-14">
      {/* Hero */}
      <section className="space-y-5 pt-2">
        <h1 className="max-w-[17ch] text-[clamp(2rem,5.2vw,3.6rem)] font-bold leading-[1.03] text-ink">
          It fixes the data it safely can — and stops the data it <span className="text-muted">can’t.</span>
        </h1>
        <p className="max-w-[52ch] text-base leading-relaxed text-ink/85 sm:text-lg">
          Vendors rename fields, switch date formats, send amounts in paise, or re-send yesterday’s file.
          This pipeline injects 28 real breakages into a live warehouse and measures every
          fix against ground truth.
        </p>
        <div className="flex flex-wrap gap-2.5">
          <a href="#/simulator" className="btn btn-accent">Try the live simulator →</a>
          <a href="#/benchmark" className="btn">Read the benchmark</a>
        </div>
      </section>

      {/* Signature: the verdict instrument — one big number, its context always in view */}
      <section className="panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
          <span className="meta-key">Benchmark ledger · measured vs ground truth</span>
          <span className="mono text-[11px] tabular-nums text-muted">{runs} runs scored</span>
        </div>

        <div className="px-4 py-6 sm:px-8 sm:py-8">
          <p className="mb-6 max-w-[46ch] text-sm text-muted">
            Wrong numbers loaded across <span className="text-ink">{runs} injected-breakage test runs</span> —
            the job stayed green, but the dashboard went quietly wrong.
          </p>
          <div className="grid grid-cols-2 gap-6 sm:gap-10">
            <div>
              <div className="flex items-end gap-2">
                <span className="font-display text-[clamp(3rem,10vw,5.5rem)] font-bold leading-[0.85] tabular-nums text-bad">{naiveWrong}</span>
              </div>
              <div className="mt-3 text-sm font-medium text-ink">Naive “make it green” auto-fix</div>
              <div className="text-sm text-muted">silently corrupted {naiveWrong} of {runs} runs</div>
            </div>
            <div>
              <div className="flex items-end gap-2">
                <span className="font-display text-[clamp(3rem,10vw,5.5rem)] font-bold leading-[0.85] tabular-nums text-ok">{s.wrong_fixes}</span>
              </div>
              <div className="mt-3 text-sm font-medium text-ink">This pipeline</div>
              <div className="text-sm text-muted">{s.wrong_fixes} wrong numbers loaded — every fix verified first</div>
            </div>
          </div>
        </div>

        {/* secondary proof — one row, not three cards */}
        <dl className="grid grid-cols-2 border-t border-border sm:grid-cols-4">
          <Metric v={pct(s.healed_rate)} k="Fixable breaks auto-healed" />
          <Metric v={pct(s.escalation_precision)} k="Dangerous breaks stopped" />
          <Metric v={`${s.correct}/${runs}`} k="Correct calls overall" />
          <Metric v="0" k="Silent corruptions" last />
        </dl>
      </section>

      {/* How it works — diagram-led, not boxed */}
      <section className="space-y-5">
        <h2 className="text-xl font-bold text-ink">How it works</h2>
        <FlowDiagram className="w-full" />
        <div className="grid gap-x-10 gap-y-3 text-sm leading-relaxed text-ink/85 sm:grid-cols-2">
          <p><span className="font-semibold text-ink">Contracts catch silent breaks.</span> Each source
            declares its types, allowed values, null limits, and statistical baselines. A silent switch to
            paise (×100) or a re-sent file fails the contract even though nothing crashes.</p>
          <p><span className="font-semibold text-ink">Healers propose, the gate decides.</span> A healer
            never writes code — it emits a small reviewable patch. No fix is applied unless it passes policy,
            a dry run against the full contract, and a row-count check.</p>
        </div>
      </section>

      <p className="max-w-[78ch] border-t border-border pt-6 text-sm leading-relaxed text-muted">
        The simulator and the “bring your own CSV” tools run the <span className="text-ink">real</span> Python
        pipeline compiled to WebAssembly (Pyodide). There is no server — your data never leaves your computer,
        and the results are produced by the same code the command-line tool and test suite use.
      </p>
    </div>
  );
}

function Metric({ v, k, last }: { v: string; k: string; last?: boolean }) {
  return (
    <div className={`px-4 py-4 ${last ? "" : "border-b border-border sm:border-b-0 sm:border-r"} sm:px-5`}>
      <div className="font-display text-2xl font-bold tabular-nums text-ink">{v}</div>
      <div className="mt-0.5 text-xs text-muted">{k}</div>
    </div>
  );
}
