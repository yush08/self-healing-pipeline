import { useState } from "react";
import type { SimResult, UploadResult } from "../lib/types";
import { inferContract, checkUpload, useEngine } from "../engine/engine";
import { OutcomeBadge } from "../components/OutcomeBadge";
import { Violations, DecisionPanel, IncidentCard } from "../components/DecisionPanel";

// Pyodide copies the whole file into WebAssembly memory and parses it with pandas. Measured in
// Chrome: 10 MB ~3s, 50 MB ~16s, 100 MB ~36s (sluggish), 200 MB freezes the tab. 25 MB (~8s) keeps
// the demo responsive with a wide margin below that failure; larger data belongs in the CLI.
const MAX_MB = 25;

const SAMPLES = [
  { file: "orders_clean.csv", label: "Clean orders", note: "passes every check" },
  { file: "orders_unit_change.csv", label: "Amounts ×100", note: "a unit mix-up — auto-healed" },
  { file: "orders_case_mismatch.csv", label: "Lower-case status", note: "case drift — auto-healed" },
  { file: "orders_null_flood.csv", label: "Missing customer IDs", note: "too broken to fix — escalated" },
];

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}

async function readFile(f: File): Promise<string> {
  if (f.size > MAX_MB * 1024 * 1024)
    throw new Error(`That file is ${(f.size / 1024 / 1024).toFixed(1)} MB. This in-browser demo handles up to ${MAX_MB} MB — split the file or run the CLI for larger data.`);
  return f.text();
}

function BeforeAfter({ r }: { r: UploadResult }) {
  if (!r.after.length) return null;
  const changed = (i: number, c: string) => (r.before[i]?.[c] ?? "") !== (r.after[i]?.[c] ?? "");
  const anyChange = r.after.some((_, i) => r.columns.some((c) => changed(i, c)));
  return (
    <div className="panel p-4">
      <h4 className="mb-1 text-sm font-semibold text-ink">
        Cleaned data <span className="font-normal text-muted">· first {r.after.length} rows</span>
      </h4>
      <p className="mb-3 text-xs text-muted">
        {anyChange
          ? <>Cells that differ from your upload (healed or type-normalised) are <span className="rounded bg-ok/15 px-1 text-ok ring-1 ring-ok/40">highlighted</span>; hover to see the original value.</>
          : "No cells were changed — the data already met the contract."}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="text-muted">
              {r.columns.map((c) => <th key={c} className="border-b border-border px-2 py-1.5 font-semibold">{c}</th>)}
            </tr>
          </thead>
          <tbody className="tnum">
            {r.after.map((row, i) => (
              <tr key={i} className="border-b border-border/50">
                {r.columns.map((c) => (
                  <td key={c} title={changed(i, c) ? `was: ${r.before[i]?.[c] ?? "—"}` : undefined}
                    className={`px-2 py-1.5 ${changed(i, c) ? "rounded bg-ok/15 text-ok ring-1 ring-ok/40" : "text-ink/90"}`}>
                    {row[c]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function BringYourOwnCsv() {
  const engine = useEngine();
  const [goodName, setGoodName] = useState("");
  const [goodCsv, setGoodCsv] = useState("");
  const [kind, setKind] = useState<"master" | "transactional">("master");
  const [yaml, setYaml] = useState("");
  const [inferring, setInferring] = useState(false);

  const [candName, setCandName] = useState("");
  const [candCsv, setCandCsv] = useState("");
  const [result, setResult] = useState<UploadResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function learn(csv: string, name: string, k = kind): Promise<string> {
    setGoodCsv(csv); setGoodName(name); setResult(null); setError(null); setInferring(true);
    try { const y = await inferContract(csv, k); setYaml(y); return y; }
    catch (e: any) { setError(String(e?.message || e)); return ""; }
    finally { setInferring(false); }
  }

  async function changeKind(k: "master" | "transactional") {
    setKind(k);
    if (goodCsv) await learn(goodCsv, goodName, k);
  }

  // contract defaults to the state value, but callers pass it explicitly to avoid stale React state
  async function check(csv = candCsv, contract = yaml) {
    if (!contract || !csv) return;
    setBusy(true); setError(null);
    try { setResult(await checkUpload(csv, contract, "rules")); }
    catch (e: any) { setError(String(e?.message || e)); }
    finally { setBusy(false); }
  }

  function onPick(setCsv: (s: string) => void, setName: (s: string) => void, after?: (csv: string, name: string) => void) {
    return async (e: React.ChangeEvent<HTMLInputElement>) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try { const t = await readFile(f); setCsv(t); setName(f.name); setError(null); after?.(t, f.name); }
      catch (err: any) { setError(String(err?.message || err)); }
      e.target.value = "";
    };
  }

  async function demo() {
    const [clean, broken] = await Promise.all([
      fetch("/samples/orders_clean.csv").then((r) => r.text()),
      fetch("/samples/orders_unit_change.csv").then((r) => r.text()),
    ]);
    setKind("master");
    const y = await learn(clean, "orders_clean.csv", "master");
    setCandCsv(broken); setCandName("orders_unit_change.csv");
    if (y) await check(broken, y);
  }

  async function loadSample(file: string, into: "good" | "cand"): Promise<string> {
    const t = await fetch("/samples/" + file).then((r) => r.text());
    if (into === "good") await learn(t, file);
    else { setCandCsv(t); setCandName(file); setError(null); }
    return t;
  }

  // shape the UploadResult for the shared decision/incident panels
  const asSim = result && ({
    violations: result.violations, decision: result.decision, patch_yaml: result.patch_yaml,
    incident_md: result.incident_md, loaded: result.outcome === "HEALED", healer: "rules",
  } as unknown as SimResult);

  const starting = (inferring || busy) && engine.stage !== "ready";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-ink">Bring your own CSV</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Give it one known-good CSV to learn a data contract, then check any delivery against it. The same
          validator, rule healer and safety gate the CLI uses run right here —{" "}
          <span className="text-ink">your files never leave your computer</span> (all processing is in your browser via WebAssembly).
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button className="btn btn-accent" onClick={demo} disabled={busy || inferring}>Try with sample data</button>
        <span className="text-xs text-muted">Loads a clean file, learns its contract, then checks a broken one.</span>
      </div>

      {starting && (
        <div className="panel p-4 text-sm text-muted">
          Starting the Python engine… {engine.pct}% — {engine.text}
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-panel2">
            <div className="h-full bg-accent transition-all" style={{ width: `${engine.pct}%` }} />
          </div>
        </div>
      )}
      {error && <div className="panel border-bad/40 bg-bad/10 p-4 text-sm text-bad">{error}</div>}

      {/* Step 1: learn the contract */}
      <div className="panel space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-ink">1 · Learn the contract from a known-good file</h2>
          <label className="btn cursor-pointer">
            {inferring ? "Learning…" : "Upload good CSV"}
            <input type="file" accept=".csv,text/csv" className="hidden"
              onChange={onPick(setGoodCsv, setGoodName, (t, n) => learn(t, n))} />
          </label>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="text-muted">or a sample:</span>
          {SAMPLES.slice(0, 1).map((s) => (
            <button key={s.file} className="rounded border border-border px-2 py-0.5 text-muted hover:text-ink"
              onClick={() => loadSample(s.file, "good")}>{s.label}</button>
          ))}
        </div>

        <fieldset className="flex flex-wrap items-center gap-4 text-sm">
          <span className="text-xs font-semibold text-muted">Source kind</span>
          {(["master", "transactional"] as const).map((k) => (
            <label key={k} className="flex items-center gap-1.5 text-ink/90">
              <input type="radio" name="kind" checked={kind === k} onChange={() => changeKind(k)} /> {k}
            </label>
          ))}
          <span className="text-xs text-muted">
            {kind === "master"
              ? "Master data (a full snapshot each time) — re-sending the same records is fine."
              : "Transactional (new records each time) — re-sending an old file is flagged as stale."}
          </span>
        </fieldset>

        {yaml ? (
          <label className="block space-y-1">
            <span className="text-xs text-muted">Inferred contract from <code className="text-accent">{goodName}</code> — edit as needed:</span>
            <textarea value={yaml} onChange={(e) => setYaml(e.target.value)} spellCheck={false}
              className="h-64 w-full rounded-md border border-border bg-panel2 p-3 font-mono text-xs text-ink" />
          </label>
        ) : (
          <p className="text-sm text-muted">No contract yet — upload a clean CSV (or use the sample) to learn one.</p>
        )}
      </div>

      {/* Step 2: check a delivery */}
      <div className="panel space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-ink">2 · Check a delivery against the contract</h2>
          <div className="flex items-center gap-2">
            <label className={`btn cursor-pointer ${!yaml ? "pointer-events-none opacity-50" : ""}`}>
              Upload CSV to check
              <input type="file" accept=".csv,text/csv" className="hidden"
                onChange={onPick(setCandCsv, setCandName, (t) => check(t))} />
            </label>
            <button className="btn btn-accent" onClick={() => check()} disabled={!yaml || !candCsv || busy}>
              {busy ? "Checking…" : "Check"}
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="text-muted">or a sample:</span>
          {SAMPLES.map((s) => (
            <button key={s.file} disabled={!yaml}
              className="rounded border border-border px-2 py-0.5 text-muted hover:text-ink disabled:opacity-40"
              onClick={() => loadSample(s.file, "cand").then((t) => check(t))} title={s.note}>{s.label}</button>
          ))}
        </div>
        {candName && <p className="text-xs text-muted">Checking <code className="text-accent">{candName}</code>.</p>}
      </div>

      {/* Results */}
      {result && asSim && (
        <div className={busy ? "pointer-events-none opacity-60" : ""}>
          <div className="space-y-6">
            <div className="panel flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="flex items-center gap-3">
                <OutcomeBadge outcome={result.outcome} big />
                <div className="text-sm text-muted">
                  {result.rows.toLocaleString()} rows ·{" "}
                  {result.outcome === "CLEAN" ? "passed every contract check"
                    : result.outcome === "HEALED" ? "a safe fix was found, verified and applied"
                    : "quarantined — no safe automatic fix"}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {result.cleaned_csv && <button className="btn" onClick={() => download("cleaned_" + candName, result.cleaned_csv)}>Cleaned CSV</button>}
                {result.patch_yaml && <button className="btn" onClick={() => download("patch.yaml", result.patch_yaml)}>Patch YAML</button>}
                <button className="btn" onClick={() => download("contract.yaml", yaml)}>Contract YAML</button>
                {result.incident_md && <button className="btn" onClick={() => download("incident.md", result.incident_md)}>Incident report</button>}
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <Violations r={asSim} />
              <DecisionPanel r={asSim} />
            </div>
            <BeforeAfter r={result} />
            <IncidentCard r={asSim} />
          </div>
        </div>
      )}
    </div>
  );
}
