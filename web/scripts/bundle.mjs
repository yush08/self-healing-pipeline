// Bundle the REAL shp package + contracts + the web runner into one JSON the Pyodide worker
// unpacks into its virtual filesystem. No Python is hand-copied; this reads it from the repo.
import { readdirSync, statSync, readFileSync, writeFileSync, mkdirSync } from "fs";
import { join, relative, dirname } from "path";
import { fileURLToPath } from "url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const web = join(here, "..");

function walk(dir, base, out) {
  for (const entry of readdirSync(dir)) {
    if (entry === "__pycache__") continue;
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walk(p, base, out);
    else out[relative(base, p).split("\\").join("/")] = readFileSync(p, "utf8");
  }
}

const files = {};
for (const sub of ["shp", "contracts"]) walk(join(root, sub), root, files);
files["runner.py"] = readFileSync(join(web, "python", "runner.py"), "utf8");

const outDir = join(web, "public");
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "shp_files.json"), JSON.stringify(files));
console.log(`bundled ${Object.keys(files).length} files -> web/public/shp_files.json`);
