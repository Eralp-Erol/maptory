import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

const file = (page, name, json) => page.locator("#file").setInputFiles({
  name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(json)),
});

test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#title")).toHaveText("Sample rail systems");
});

test("opens a sample from the empty mobile workspace and preserves it on reload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await file(page, "empty.maptory.json", {
    format: "maptory-workspace", version: 1, revision: 0, sources: [], groups: [],
  });
  await expect(page.locator("#title")).toHaveText("Empty workspace");
  await page.locator("#browse").click();
  await expect(page.locator("#example-maps button")).toHaveCount(5);
  const city = page.getByRole("button", { name: "New York City Subway", exact: true });
  const failureRoute = "**/demos/nyc-subway.maptory.json";
  await page.route(failureRoute, route => route.fulfill({ status: 503 }));
  await city.click();
  await expect(page.locator("#error")).toHaveText("The example map could not be loaded.");
  await expect(page.locator("#title")).toHaveText("Empty workspace");
  await page.unroute(failureRoute);
  await city.click();
  await expect(page.locator("#title")).toHaveText("New York City Subway");
  await expect(page.locator("#count")).toHaveText("477 / 477");
  await page.reload();
  await expect(page.locator("#title")).toHaveText("New York City Subway");
  await expect(page.locator("#count")).toHaveText("477 / 477");
});

test("previews detail fields and exports the choice alongside the original value", async ({ page }) => {
  const csv = page.locator("#studio-file");
  await page.locator("#studio-open").click();
  await csv.setInputFiles({
    name: "Survey.csv", mimeType: "text/csv", buffer: Buffer.from("name,lat,lon,note\nPark,40,28,Original note"),
  });
  await page.locator("#studio-tab-layers").click();
  const section = page.locator("#studio-layers > section").filter({ has: page.getByRole("heading", { name: "Survey", exact: true }) });
  await section.getByText("Detail fields", { exact: true }).click();
  const preview = section.locator(".detail-field-preview");
  await expect(preview).toContainText("Original note");
  await section.getByRole("checkbox", { name: "note", exact: true }).uncheck();
  await expect(preview).not.toContainText("Original note");
  await page.locator("#apply-studio").click();
  await page.locator("#active-source").selectOption({ label: "Survey" });
  await page.locator("#results summary").click();
  await page.getByRole("button", { name: "Park", exact: true }).click();
  await expect(page.locator("#detail-title")).toHaveText("Park");
  await expect(page.locator("#fields")).not.toContainText("Original note");
  const pending = page.waitForEvent("download");
  await page.locator("#export").click();
  const saved = JSON.parse(await readFile(await (await pending).path(), "utf8"));
  const survey = saved.sources.find(item => item.dataset.title === "Survey").dataset;
  expect(survey.details.visibleFields).not.toContain("note");
  expect(survey.records.rows["0"].note).toBe("Original note");
  expect(survey.data.features[0].properties.note).toBe("Original note");
});
