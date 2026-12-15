import { test, expect, type Page } from "@playwright/test";

const SHOTS = "playwright-screenshots";
const PAGES = [
  { path: "#/", name: "overview" },
  { path: "#/simulator", name: "simulator" },
  { path: "#/upload", name: "your-csv" },
  { path: "#/benchmark", name: "benchmark" },
  { path: "#/how", name: "how-it-works" },
];
const VIEWPORTS = [
  { label: "390px", width: 390, height: 844 },
  { label: "1280px", width: 1280, height: 900 },
];

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

for (const vp of VIEWPORTS) {
  for (const p of PAGES) {
    test(`${p.name} loads with no console errors @ ${vp.label}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const errors = watchConsole(page);
      await page.goto(p.path, { waitUntil: "load" });
      await expect(page.locator("h1").first()).toBeVisible();
      await page.waitForTimeout(800); // let any first-paint async settle
      await page.screenshot({ path: `${SHOTS}/${vp.label}/${p.name}.png`, fullPage: true });
      expect(errors, `console errors on ${p.name}:\n${errors.join("\n")}`).toEqual([]);
    });
  }
}

test("simulator runs unit_change_minor live and heals @ 1280px", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const errors = watchConsole(page);
  await page.goto("#/simulator", { waitUntil: "load" });

  await page.locator("select").first().selectOption("unit_change_minor");
  await page.getByRole("button", { name: "Run live" }).click();

  // Pyodide boots from the CDN on first run; wait for the "ran live" marker, then the verdict.
  await expect(page.getByText("ran live in your browser")).toBeVisible({ timeout: 150_000 });
  await expect(page.getByText("Healed", { exact: true }).first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/1280px/simulator-live-healed.png`, fullPage: true });
  expect(errors, `console errors:\n${errors.join("\n")}`).toEqual([]);
});

test("bring-your-own-CSV sample flow heals @ 1280px", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const errors = watchConsole(page);
  await page.goto("#/upload", { waitUntil: "load" });

  await page.getByRole("button", { name: "Try with sample data" }).click();
  await expect(page.getByText("Healed", { exact: true }).first()).toBeVisible({ timeout: 150_000 });
  await page.screenshot({ path: `${SHOTS}/1280px/your-csv-sample-healed.png`, fullPage: true });
  expect(errors, `console errors:\n${errors.join("\n")}`).toEqual([]);
});
