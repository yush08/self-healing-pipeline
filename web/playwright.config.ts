import { defineConfig } from "@playwright/test";

// E2E runs against the BUILT site (vite preview serves dist/). Live simulator and the
// bring-your-own-CSV flow download Pyodide from the CDN, so timeouts are generous.
export default defineConfig({
  testDir: "./e2e",
  outputDir: "./playwright-results",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 180_000,
  expect: { timeout: 150_000 },
  reporter: [["list"]],
  use: { baseURL: "http://localhost:4173", trace: "retain-on-failure" },
  webServer: {
    command: "npm run build && npx vite preview --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
