import { test, expect } from "@playwright/test";
import { addFiles } from "./helpers.js";

// AS-09 budgets: a 50,000-row table must import, apply, draw, search and save without freezing the page.
// Budgets are generous on purpose (CI machines vary).
const ROWS = 50000;
const BUDGET = { addToDraft: 6000, apply: 6000, search: 2500 };

function table(rows) {
  const lines = ["name,category,city,latitude,longitude"];
  for (let i = 0; i < rows; i++)
    lines.push(`Place ${i},${["cafe", "park", "museum"][i % 3]},${["İstanbul", "Ankara", "İzmir"][i % 3]},${(36 + (i % 6000) / 1000).toFixed(4)},${(26 + (i % 1800) / 100).toFixed(4)}`);
  return Buffer.from(lines.join("\n"));
}

test(`a ${ROWS.toLocaleString("en")}-row table stays within its budgets`, async ({ page }) => {
  test.setTimeout(120000);
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  const times = {};
  let start = Date.now();
  await addFiles(page, { name: "large.csv", mimeType: "text/csv", buffer: table(ROWS) });
  await expect(page.locator(".record-source").filter({ hasText: "large" })).toContainText("50,000 on the map", { timeout: 30000 });
  times.addToDraft = Date.now() - start;

  start = Date.now();
  await page.locator("#apply-studio").click();
  await expect(page.locator("#count")).toHaveText("51,791 / 51,791", { timeout: 30000 });
  times.apply = Date.now() - start;

  start = Date.now();
  await page.locator("#search").fill("cafe");
  // One search runs across every source; the rail sample has no cafés.
  await expect(page.locator("#count")).toHaveText("16,667 / 51,791", { timeout: 30000 });
  await expect(page.locator("#search-results .result")).toHaveCount(3);
  times.search = Date.now() - start;

  console.log("AS-09 50k budgets (ms):", JSON.stringify(times));
  for (const [step, ms] of Object.entries(times)) expect(ms, step).toBeLessThan(BUDGET[step]);
});
