import precomputedData from "../data/precomputed.json";
import type { SimResult } from "../lib/types";
import rulesRes from "@results/rules.json";
import naiveRes from "@results/naive.json";
import { deriveGraph, PipelineCanvas, NodeList, TONE_HEX, type Tone } from "../components/PipelineCanvas";
import { OutcomeBadge } from "../components/OutcomeBadge";
import { compactInr, OUTCOME } from "../lib/format";

const PRE = precomputedData as unknown as SimResult[];
const rules = (rulesRes as any).summary;
const naive = (naiveRes as any).summary;
const pct = (x: number) => `${Math.round(x * 100)}%`;

// One real incident, narrated below the canvas: a currency-symbol amount field, auto-healed.
const INCIDENT = PRE.find((r) => r.scenario === "currency_symbols") ?? PRE[0];

function Kpi({ v, k, sub, tone, last }: { v: string; k: string; sub?: string; tone?: "ok" | "bad"; last?: boolean }) {
  return (
    <div className={`px-4 py-4 sm:px-5 ${last ? "" : "border-b border-border sm:border-b-0 sm:border-r"}`}>
      <div className={`text-3xl font-bold tabular-nums ${tone === "bad" ? "text-bad" : tone === "ok" ? "text-ok" : "text-ink"}`}>{v}</div>
      <div className="mt-1 text-xs text-ink/80">{k}</div>
      {sub && <div className="mt-0.5 text-[11px] text-muted">{sub}</div>}
    </div>
  );
}

function Timeline({ r }: { r: SimResult }) {
  const c = r.chart.chaos;
  const d = r.decision;
  const rows: { label: string; detail: string; tone: Tone }[] = [
    { label: `${r.source} delivered`, detail: `${c.delivered ?? 0} rows arrived`, tone: "muted" },
    ...r.violations.map((v) => ({ label: `Contract · ${v.code}`, detail: `${v.column ? v.column + " — " : ""}${v.message}`, tone: "warn" as Tone })),
    ...(d ? [{ label: `Healer · ${d.action === "heal" ? "proposed a patch" : "escalated"}`, detail: d.root_cause, tone: (d.action === "heal" ? "ok" : "warn") as Tone }] : []),
    { label: "Safety gate", detail: r.loaded ? "verified — contract clean, rows & baselines OK" : "no safe fix — paged on-call", tone: r.loaded ? "ok" : "bad" },
    { label: OUTCOME[r.outcome]?.label ?? r.outcome, detail: r.loaded ? `${compactInr(c.chosen.revenue)} loaded correctly` : "0 rows published", tone: (OUTCOME[r.outcome]?.tone ?? "warn") as Tone },
  ];
  return (
    <ol className="relative space-y-3">
      {rows.map((s, i) => (
        <li key={i} className="relative flex gap-3">
          {i < rows.length - 1 && <span className="absolute left-[3px] top-4 h-[calc(100%+0.25rem)] w-px bg-border" aria-hidden />}
          <span className="relative z-[1] mt-1.5 h-[7px] w-[7px] shrink-0 rounded-full" style={{ background: TONE_HEX[s.tone] }} />
          <div className="min-w-0">
            <div className="text-sm text-ink">{s.label}</div>
            <div className="text-xs text-muted">{s.detail}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function Overview() {
  const g = deriveGraph(INCIDENT);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-ink">Self-healing data pipeline</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          It fixes the data it safely can and stops the data it can’t — every fix scored against ground truth,
          running the real Python pipeline in your browser.
        </p>
      </div>

      {/* KPI strip — the 60-vs-0 kept side by side, in context */}
      <section className="panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
          <span className="meta-key">Benchmark ledger · wrong numbers loaded, scored vs ground truth</span>
          <span className="mono text-[11px] tabular-nums text-muted">{rules.runs} test runs</span>
        </div>
        <dl className="grid grid-cols-2 sm:grid-cols-4">
          <Kpi v={String(naive.wrong_fixes)} tone="bad" k="Loaded by the naive “make it green” fix" sub={`of ${rules.runs} runs`} />
          <Kpi v={String(rules.wrong_fixes)} tone="ok" k="Loaded by this pipeline" sub="every fix verified first" />
          <Kpi v={pct(rules.healed_rate)} k="Fixable breaks auto-healed" />
          <Kpi v={pct(rules.escalation_precision)} k="Dangerous breaks stopped" last />
        </dl>
      </section>

      {/* One real incident: the pipeline graph + its activity timeline */}
      <section className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
        <div className="panel p-3">
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="meta-key">Pipeline · one real incident</span>
            <OutcomeBadge outcome={INCIDENT.outcome} />
          </div>
          <div className="grid-canvas overflow-hidden rounded-lg border border-border">
            <div className="hidden h-[300px] lg:block"><PipelineCanvas g={g} /></div>
            <div className="p-3 lg:hidden"><NodeList g={g} /></div>
          </div>
        </div>
        <div className="panel p-4">
          <div className="meta-key mb-3">Activity · {INCIDENT.description}</div>
          <Timeline r={INCIDENT} />
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <a href="#/simulator" className="btn btn-primary">Open the simulator</a>
        <a href="#/benchmark" className="btn">Read the benchmark</a>
      </div>
    </div>
  );
}
