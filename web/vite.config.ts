import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "path";

// The Overview page reads the committed results/*.json straight from the repo (never hard-coded),
// so the build needs read access to the repo root and an alias to it.
const repoRoot = resolve(__dirname, "..");

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@results": resolve(repoRoot, "results") } },
  worker: { format: "es" },
  server: { fs: { allow: [__dirname, repoRoot] } },
});
