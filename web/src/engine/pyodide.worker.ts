/// <reference lib="webworker" />
// Runs the REAL shp pipeline in the browser via Pyodide, off the main thread so the UI never
// freezes. Loaded as a module worker; Pyodide itself is pulled from the official CDN (pinned).
const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";

type Out =
  | { type: "status"; stage: string; pct: number; text: string }
  | { type: "ready" }
  | { type: "result"; id: number; data: unknown }
  | { type: "error"; id?: number; message: string };

const post = (m: Out) => (self as DedicatedWorkerGlobalScope).postMessage(m);

let pyodide: any;
let ready = false;
let booting: Promise<void> | null = null;

async function boot() {
  post({ type: "status", stage: "runtime", pct: 8, text: "Downloading Python runtime…" });
  const { loadPyodide } = await import(/* @vite-ignore */ PYODIDE + "pyodide.mjs");
  pyodide = await loadPyodide({ indexURL: PYODIDE });

  post({ type: "status", stage: "packages", pct: 45, text: "Loading pandas, DuckDB, PyYAML…" });
  await pyodide.loadPackage(["pandas", "duckdb", "pyyaml"]);

  post({ type: "status", stage: "history", pct: 80, text: "Unpacking the pipeline…" });
  const files = await (await fetch("/shp_files.json")).json();
  for (const [path, content] of Object.entries(files as Record<string, string>)) {
    const full = "/app/" + path;
    pyodide.FS.mkdirTree(full.slice(0, full.lastIndexOf("/")));
    pyodide.FS.writeFile(full, content as string);
  }
  pyodide.runPython(`import sys; sys.path.insert(0, "/app")`);

  post({ type: "status", stage: "history", pct: 90, text: "Building 7-day history baseline…" });
  await pyodide.runPythonAsync(`import runner; runner.get_base(1)`);

  ready = true;
  post({ type: "status", stage: "ready", pct: 100, text: "Python engine ready" });
  post({ type: "ready" });
}

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data;
  if (msg.type === "boot") {
    if (!booting) booting = boot().catch((err) => {
      post({ type: "error", message: String(err?.message || err) });
      throw err;
    });
    return;
  }
  if (msg.type === "run" || msg.type === "infer" || msg.type === "check") {
    try {
      if (!ready) { if (!booting) booting = boot(); await booting; }
      let data: unknown;
      if (msg.type === "run") {
        pyodide.globals.set("_scn", msg.scenario);
        pyodide.globals.set("_seed", msg.seed);
        pyodide.globals.set("_heal", msg.healer);
        data = JSON.parse(await pyodide.runPythonAsync(
          `import json, runner; json.dumps(runner.run_simulation(_scn, _seed, _heal))`));
      } else if (msg.type === "infer") {
        pyodide.globals.set("_csv", msg.csv);
        pyodide.globals.set("_kind", msg.kind);
        data = await pyodide.runPythonAsync(`import runner; runner.infer_yaml(_csv, _kind)`);
      } else {
        pyodide.globals.set("_csv", msg.csv);
        pyodide.globals.set("_contract", msg.contract);
        pyodide.globals.set("_heal", msg.healer);
        data = JSON.parse(await pyodide.runPythonAsync(
          `import json, runner; json.dumps(runner.run_upload(_csv, _contract, _heal))`));
      }
      post({ type: "result", id: msg.id, data });
    } catch (err: any) {
      post({ type: "error", id: msg.id, message: String(err?.message || err) });
    }
  }
};
