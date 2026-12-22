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

// The inferred contract comes back as regular, machine-dumped YAML. Parse that known shape into a
// scannable key-value panel; the raw text stays editable in a collapsible below. Returns null on
// anything unexpected, so the raw editor is always the source of truth.
type Col = { name: string; type: string; nulls: string; rules: string[] };
function parseContract(y: string): { meta: [string, string][]; columns: Col[] } | null {
  const lines = y.replace(/\r/g, "").split("\n");
  const meta: [string, string][] = [];
  const scalar = (k: string) => { const l = lines.find((x) => x.startsWith(k + ": ")); return l ? l.slice(k.length + 2).trim() : ""; };
  for (const k of ["source", "kind", "format"]) { const v = scalar(k); if (v) meta.push([k, v]); }
  const pkI = lines.indexOf("primary_key:");
  if (pkI >= 0) {
    const pk: string[] = [];
    for (let j = pkI + 1; j < lines.length && /^- /.test(lines[j]); j++) pk.push(lines[j].slice(2).trim());
    if (pk.length) meta.push(["primary key", pk.join(", ")]);
  }
  const columns: Col[] = [];
  const colI = lines.indexOf("columns:");
  if (colI >= 0) {
    let cur: Col | null = null, inAllowed = false, allowed: string[] = [];
    const flush = () => { if (cur) { if (allowed.length) cur.rules.push(allowed.join(" / ")); columns.push(cur); } };
    for (let j = colI + 1; j < lines.length; j++) {
      const line = lines[j];
      if (line === "") continue;
      if (!line.startsWith("  ")) break; // dedented out of the columns block
      const nameM = line.match(/^  (\S+):\s*$/);
      const itemM = line.match(/^ {4}- (.+)$/);
      const propM = line.match(/^ {4}(\w+):\s*(.*)$/);
      if (nameM) { flush(); cur = { name: nameM[1], type: "", nulls: "", rules: [] }; inAllowed = false; allowed = []; }
      else if (itemM && inAllowed) allowed.push(itemM[1].trim());
      else if (propM && cur) {
        const [, k, v] = propM;
        inAllowed = k === "allowed";
        if (k === "type") cur.type = v;
        else if (k === "max_null_rate") cur.nulls = `≤${Math.round(parseFloat(v) * 100)}% null`;
        else if (k === "min") cur.rules.push(`min ${v}`);
        else if (k === "max") cur.rules.push(`max ${v}`);
      }
    }
    flush();
  }
  return columns.length ? { meta, columns } : null;
}

function ContractPanel({ yaml, name }: { yaml: string; name: string }) {
  const c = parseContract(yaml);
  if (!c) return null;
  return (
    <div className="panel-2 overflow-hidden rounded-lg">
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <span className="meta-key">Inferred contract · {name}</span>
        <span className="mono text-[11px] text-muted">{c.columns.length} columns</span>
      </div>
      <dl className="flex flex-wrap gap-x-5 gap-y-1 px-3 py-2 text-xs">
        {c.meta.map(([k, v]) => (
          <div key={k} className="flex gap-1.5"><dt className="text-muted">{k}</dt><dd className="mono text-ink">{v}</dd></div>
        ))}
      </dl>
      <div className="overflow-x-auto border-t border-border">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="text-muted">
              <th className="px-3 py-1.5 font-semibold">Column</th>
              <th className="px-3 py-1.5 font-semibold">Type</th>
              <th className="px-3 py-1.5 font-semibold">Rules</th>
            </tr>
          </thead>
          <tbody>
            {c.columns.map((col) => (
              <tr key={col.name} className="border-t border-border/60 transition-colors hover:bg-white/[0.03]">
                <td className="whitespace-nowrap px-3 py-1.5"><code className="text-accent">{col.name}</code></td>
                <td className="px-3 py-1.5"><span className="pill">{col.type || "—"}</span></td>
                <td className="px-3 py-1.5">
                  {col.nulls && <span className="mr-2 text-muted">{col.nulls}</span>}
                  {col.rules.map((r, i) => <span key={i} className="pill mr-1 whitespace-nowrap">{r}</span>)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// one-time self-check: the parser must read a known inferred contract
{
  const t = parseContract("source: upload\nkind: master\nprimary_key:\n- id\ncolumns:\n  id:\n    type: int\n    max_null_rate: 0.05\n    min: 0\n  cur:\n    type: string\n    allowed:\n    - A\n    - B\n");
  console.assert(!!t && t.columns.length === 2 && t.columns[1].rules.join().includes("A / B") && t.columns[0].nulls === "≤5% null", "parseContract self-check failed", t);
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
              <tr key={i} className="border-b border-border/50 transition-colors hover:bg-white/[0.03]">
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
          <div className="space-y-2">
            <ContractPanel yaml={yaml} name={goodName} />
            <details className="text-xs">
              <summary className="cursor-pointer select-none text-muted hover:text-ink">Edit the raw contract YAML</summary>
              <textarea value={yaml} onChange={(e) => setYaml(e.target.value)} spellCheck={false}
                className="mt-2 h-64 w-full rounded-md border border-border bg-panel2 p-3 font-mono text-xs text-ink" />
            </details>
          </div>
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
