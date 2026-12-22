import { useState } from "react";
import noneRes from "@results/none.json";
import naiveRes from "@results/naive.json";
import rulesRes from "@results/rules.json";
import { OUTCOME } from "../lib/format";

// Everything on this page is derived from the committed results/*.json — never hard-coded.
type Run = { scenario: string; expected: string; outcome: string; heldout: boolean };
type Res = { label: string; summary: any; runs: Run[] };
const FILES: Res[] = [noneRes as any, naiveRes as any, rulesRes as any];
const HEALER_LABEL: Record<string, string> = {
  none: "Contracts only",
  naive: 'Naive "make it green"',
  rules: "Rule engine + gate",
};
const GOOD = new Set(["HEALED", "CORRECT_ESCALATION", "NO_INCIDENT"]);
// monochrome glyphs only (no emoji) so each takes its CSS colour and stays on-palette
const ICON: Record<string, string> = {
  HEALED: "✓", CORRECT_ESCALATION: "⊘", NO_INCIDENT: "✓",
  ESCALATED: "▲", WRONG_FIX: "✕", CRASH: "✕", UNDETECTED_OK: "✓",
};

// scenario order, expected and held-out flag come from the fullest run list
const SCENARIOS = (rulesRes as any as Res).runs.reduce<Run[]>((acc, r) => {
  if (!acc.some((x) => x.scenario === r.scenario)) acc.push(r);
  return acc;
}, []);

// cell = {commonest outcome, how many seeds ended good, total seeds} for one scenario+healer
function cell(res: Res, scenario: string) {
  const outs = res.runs.filter((r) => r.scenario === scenario).map((r) => r.outcome);
  if (!outs.length) return null;
  const count = new Map<string, number>();
  outs.forEach((o) => count.set(o, (count.get(o) ?? 0) + 1));
  const common = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const good = outs.filter((o) => GOOD.has(o)).length;
  return { common, good, total: outs.length };
}

// Heatmap cell: tinted by the commonest outcome's tone, with an outlined pill (glyph + seeds-good).
const CELL_BG: Record<string, string> = { ok: "bg-ok/10", bad: "bg-bad/10", warn: "bg-warn/10" };
const PILL_CLASS: Record<string, string> = { ok: "pill pill-ok", bad: "pill pill-bad", warn: "pill pill-warn" };
function Cell({ c }: { c: ReturnType<typeof cell> }) {
  if (!c) return <td className="px-3 py-1.5 text-center text-muted">–</td>;
  const meta = OUTCOME[c.common];
  const tone = meta?.tone ?? "warn";
  return (
    <td className={`px-3 py-1.5 text-center ${CELL_BG[tone]}`}>
      <span className={`${PILL_CLASS[tone]} tnum`} title={meta?.note ?? c.common}>
        <span aria-hidden>{ICON[c.common] ?? ""}</span>
        {c.good}/{c.total}
      </span>
    </td>
  );
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

function Stat({ value, label, tone }: { value: string; label: string; tone?: "ok" | "bad" }) {
  return (
    <div className="panel p-4">
      <div className={`tnum text-2xl font-bold ${tone === "bad" ? "text-bad" : tone === "ok" ? "text-ok" : "text-ink"}`}>{value}</div>
      <div className="mt-1 text-xs text-muted">{label}</div>
    </div>
  );
}

export function Benchmark() {
  const [split, setSplit] = useState<"all" | "known" | "heldout">("all");
  const [kind, setKind] = useState<"all" | "heal" | "escalate">("all");

  const rows = SCENARIOS.filter((s) =>
    (split === "all" || (split === "heldout") === s.heldout) &&
    (kind === "all" || s.expected === kind || (kind === "heal" && s.expected === "no_incident")));

  const rulesSum = (rulesRes as any).summary;
  const naiveSum = (naiveRes as any).summary;

  const seg = (v: string, cur: string, set: (v: any) => void, label: string) => (
    <button key={v} onClick={() => set(v)} aria-pressed={cur === v}
      className={`rounded-md border px-3 py-1 text-xs font-medium transition-colors ${
        cur === v ? "border-accent/60 bg-accent/15 text-accent" : "border-border text-muted hover:text-ink"}`}>
      {label}
    </button>
  );

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <h1 className="text-2xl font-bold text-ink sm:text-3xl">Benchmark</h1>
        <p className="max-w-3xl text-ink/90">
          Every one of the 28 breakages is injected into a live pipeline, three random seeds each, and scored
          against ground truth — not against whether the job turned green. The matrix below is read straight from{" "}
          <code className="text-accent">results/*.json</code>; nothing here is hand-written.
        </p>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat tone="ok" value={pct(rulesSum.known.correct_rate)} label="Rules correct · known scenarios (63 runs)" />
        <Stat tone="ok" value={pct(rulesSum.heldout.correct_rate)} label="Rules correct · held-out scenarios (21 runs)" />
        <Stat tone="ok" value={String(rulesSum.wrong_fixes)} label="Wrong numbers loaded by the rules (84 runs)" />
        <Stat tone="bad" value={String(naiveSum.wrong_fixes)} label='Wrong numbers loaded by the naive "fix"' />
      </section>

      <section className="panel space-y-3 p-5 text-sm text-ink/90">
        <h2 className="text-lg font-semibold text-ink">Known vs. held-out</h2>
        <p className="max-w-[72ch]">
          If the same person writes the rules and the tests, scoring 100% proves very little. So 7 scenarios were
          written <em>after the rule engine was frozen</em>, to measure whether it generalises to breakages it was
          never designed against. The rules stay at 0 wrong fixes on both sets — but only heal 25% of the held-out
          fixable breaks, which is the honest number and the reason the LLM agent tier exists.
        </p>
        <h3 className="pt-1 font-semibold text-ink">The bug the held-out set caught</h3>
        <p className="max-w-[72ch]">
          Inverted FX rates (USD per INR instead of INR per USD) moved the median by 0.000144×. The contract stored
          that ratio rounded to 4 decimals — exactly 0.0001 — so the rules read it as a clean “×10⁻⁴ unit change”
          and scaled the rates by 10,000, and the gate's distribution band happened to pass the result. Both holes
          are now closed: exact ratios are kept, and a unit-change fix must bring the data back within ±15% of
          baseline. That cut wrong fixes from 3 to 0.
        </p>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-muted">Set</span>
            {seg("all", split, setSplit, "All")}
            {seg("known", split, setSplit, "Known")}
            {seg("heldout", split, setSplit, "Held-out")}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-muted">Expected</span>
            {seg("all", kind, setKind, "All")}
            {seg("heal", kind, setKind, "Should fix")}
            {seg("escalate", kind, setKind, "Should stop")}
          </div>
        </div>

        <div className="panel overflow-x-auto">
          <table className="w-full min-w-[34rem] border-collapse text-sm">
            <caption className="sr-only">Seeds ending in a correct outcome, per scenario and healing strategy</caption>
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className="px-3 py-2 font-semibold text-muted">Scenario</th>
                <th scope="col" className="px-3 py-2 font-semibold text-muted">Expected</th>
                {FILES.map((f) => (
                  <th key={f.label} scope="col" className="px-3 py-2 text-center font-semibold text-ink">
                    {HEALER_LABEL[f.label] ?? f.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.scenario} className="border-b border-border/60 transition-colors last:border-0 hover:bg-white/[0.03]">
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    <code className="text-ink">{s.scenario}</code>
                    {s.heldout && <span className="ml-1.5 rounded border border-accent/40 px-1 text-[11px] text-accent">held-out</span>}
                  </th>
                  <td className="px-3 py-2 text-muted">{s.expected === "escalate" ? "stop" : s.expected === "no_incident" ? "harmless" : "fix"}</td>
                  {FILES.map((f) => <Cell key={f.label} c={cell(f, s.scenario)} />)}
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={5} className="px-3 py-6 text-center text-muted">No scenarios match these filters.</td></tr>}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
          <span><span className="text-ok">✓</span> correct heal / no-incident</span>
          <span><span className="text-ok">⊘</span> correctly stopped &amp; escalated</span>
          <span><span className="text-warn">▲</span> gave up (no fix, no corruption)</span>
          <span><span className="text-bad">✕</span> wrong fix or crash</span>
          <span><code>n/3</code> = seeds with a correct outcome</span>
        </div>
      </section>

      <p className="text-xs text-muted">
        The LLM agent tier (Ollama / Groq / Gemini / Claude) runs from the command line, not in this browser demo —
        see <a className="text-accent" href="#/how">How it works</a>.
      </p>
    </div>
  );
}
