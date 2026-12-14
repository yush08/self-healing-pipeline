import { useEffect, useRef, useState } from "react";
import precomputedData from "../data/precomputed.json";
import type { SimResult } from "../lib/types";
import { runLive, useEngine } from "../engine/engine";
import { OutcomeBadge } from "../components/OutcomeBadge";
import { RevenueChart } from "../components/RevenueChart";
import { SampleRows } from "../components/SampleRows";
import { Violations, DecisionPanel, IncidentCard } from "../components/DecisionPanel";

const PRECOMPUTED = precomputedData as unknown as SimResult[];
const BY_NAME = new Map(PRECOMPUTED.map((r) => [r.scenario, r]));
const SEEDS = [1, 2, 3, 4, 5];
const HEALERS = [
  { id: "rules", label: "Rule engine + gate" },
  { id: "naive", label: 'Naive "make it green"' },
  { id: "none", label: "Contracts only (no healing)" },
];
const isDefault = (seed: number, healer: string) => seed === 1 && healer === "rules";

function ScenarioSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const fix = PRECOMPUTED.filter((r) => r.expected !== "escalate");
  const stop = PRECOMPUTED.filter((r) => r.expected === "escalate");
  const opt = (r: SimResult) => (
    <option key={r.scenario} value={r.scenario}>{r.scenario}{r.heldout ? " (held-out)" : ""}</option>
  );
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}
      className="w-full rounded-md border border-border bg-panel2 px-3 py-2 text-sm text-ink">
      <optgroup label="Should fix (format drift)">{fix.map(opt)}</optgroup>
      <optgroup label="Should stop (bad content)">{stop.map(opt)}</optgroup>
    </select>
  );
}

export function Simulator() {
  const engine = useEngine();
  const [scenario, setScenario] = useState(PRECOMPUTED[0].scenario);
  const [seed, setSeed] = useState(1);
  const [healer, setHealer] = useState("rules");
  const [result, setResult] = useState<SimResult>(PRECOMPUTED[0]);
  const [source, setSource] = useState<"precomputed" | "live">("precomputed");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runSeq = useRef(0);

  const meta = BY_NAME.get(scenario)!;

  async function run(scn: string, sd: number, hl: string, force = false) {
    if (!force && isDefault(sd, hl)) {
      setResult(BY_NAME.get(scn)!);
      setSource("precomputed");
      setError(null);
      return;
    }
    const seq = ++runSeq.current;
    setRunning(true);
    setError(null);
    try {
      const r = await runLive(scn, sd, hl);
      if (seq === runSeq.current) { setResult(r); setSource("live"); }
    } catch (e: any) {
      if (seq === runSeq.current) setError(String(e?.message || e));
    } finally {
      if (seq === runSeq.current) setRunning(false);
    }
  }

  // react to scenario/seed/healer changes: instant precomputed for the default, else run live
  useEffect(() => { run(scenario, seed, healer); /* eslint-disable-next-line */ }, [scenario, seed, healer]);

  function randomBreak() {
    const pick = PRECOMPUTED[Math.floor(Math.random() * PRECOMPUTED.length)].scenario;
    setScenario(pick);
  }

  const expectedLabel = meta.expected === "escalate" ? "should stop" : meta.expected === "heal" ? "should fix" : "harmless";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-ink">Live simulator</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Pick a breakage, a random seed, and a healing strategy. The pipeline runs 7 clean days to learn baselines,
          then the chaos day. Seed&nbsp;1 with the rule engine is precomputed and shown instantly; anything else runs
          live in your browser.
        </p>
      </div>

      {/* controls */}
      <div className="panel grid gap-4 p-4 md:grid-cols-[2fr_1fr_1.5fr_auto]">
        <label className="space-y-1">
          <span className="text-xs font-semibold text-muted">Breakage scenario</span>
          <ScenarioSelect value={scenario} onChange={setScenario} />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-semibold text-muted">Seed</span>
          <select value={seed} onChange={(e) => setSeed(Number(e.target.value))}
            className="w-full rounded-md border border-border bg-panel2 px-3 py-2 text-sm text-ink">
            {SEEDS.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-xs font-semibold text-muted">Healer</span>
          <select value={healer} onChange={(e) => setHealer(e.target.value)}
            className="w-full rounded-md border border-border bg-panel2 px-3 py-2 text-sm text-ink">
            {HEALERS.map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}
          </select>
        </label>
        <div className="flex items-end gap-2">
          <button className="btn" onClick={randomBreak} disabled={running}>Break something random</button>
          <button className="btn btn-accent" onClick={() => run(scenario, seed, healer, true)} disabled={running}>
            Run live
          </button>
        </div>
      </div>

      {/* result header */}
      <div className="panel flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <OutcomeBadge outcome={result.outcome} big />
          <div>
            <div className="text-sm font-medium text-ink">{meta.description}</div>
            <div className="text-xs text-muted">
              <code className="text-accent">{scenario}</code> · {expectedLabel}{meta.heldout ? " · held-out test" : ""} · {result.detail}
            </div>
          </div>
        </div>
        <span className={`rounded-md border px-2 py-0.5 text-xs ${source === "live" ? "border-accent/50 text-accent" : "border-border text-muted"}`}>
          {running ? "running live…" : source === "live" ? "ran live in your browser" : "precomputed (seed 1 · rules)"}
        </span>
      </div>

      {error && (
        <div className="panel border-bad/40 bg-bad/10 p-4 text-sm text-bad">
          Live run failed: {error}
        </div>
      )}
      {running && engine.stage !== "ready" && (
        <div className="panel p-4 text-sm text-muted">
          Starting the Python engine… {engine.pct}% — {engine.text}
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-panel2">
            <div className="h-full bg-accent transition-all" style={{ width: `${engine.pct}%` }} />
          </div>
        </div>
      )}

      <div className={running ? "pointer-events-none opacity-60" : ""}>
        <div className="space-y-6">
          <RevenueChart r={result} />
          <SampleRows r={result} />
          <div className="grid gap-6 lg:grid-cols-2">
            <Violations r={result} />
            <DecisionPanel r={result} />
          </div>
          <IncidentCard r={result} />
        </div>
      </div>
    </div>
  );
}
