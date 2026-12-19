import { test, expect } from "@playwright/test";
import { addFiles, mapMenu, sourceMenu } from "./helpers.js";
import { readFile } from "node:fs/promises";

const file = (page, name, json) => page.locator("#file").setInputFiles({
  name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(json)),
});

test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
});

test("opens a sample from the empty mobile workspace and preserves it on reload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await file(page, "empty.maptory.json", {
    format: "maptory-workspace", version: 1, revision: 0, sources: [], groups: [],
  });
  await expect(page.locator("#workspace-name")).toHaveText("Empty map");
  await page.locator("#toggle-layers").click();
  await expect(page.locator("#example-maps button")).toHaveCount(5);
  const city = page.getByRole("button", { name: "New York City Subway", exact: true });
  const failureRoute = "**/demos/nyc-subway.maptory.json";
  await page.route(failureRoute, route => route.fulfill({ status: 503 }));
  await city.click();
  await expect(page.locator("#error")).toHaveText("The example map couldn't be loaded. Check the connection and try again.");
  await expect(page.locator("#workspace-name")).toHaveText("Empty map");
  await page.unroute(failureRoute);
  await city.click();
  await expect(page.locator("#workspace-name")).toHaveText("New York City Subway");
  await expect(page.locator("#count")).toHaveText("477 / 477");
  await page.reload();
  await expect(page.locator("#workspace-name")).toHaveText("New York City Subway");
  await expect(page.locator("#count")).toHaveText("477 / 477");
});

test("previews detail fields and exports the choice alongside the original value", async ({ page }) => {
  await addFiles(page, {
    name: "Survey.csv", mimeType: "text/csv", buffer: Buffer.from("name,lat,lon,note\nPark,40,28,Original note"),
  });
  const section = page.locator("#studio-records > section").filter({ has: page.getByRole("heading", { name: "Survey", exact: true }) });
  await section.getByText("Detail fields", { exact: true }).click();
  const preview = section.locator(".detail-field-preview");
  await expect(preview).toContainText("Original note");
  await section.getByRole("checkbox", { name: "note", exact: true }).uncheck();
  await expect(preview).not.toContainText("Original note");
  await page.locator("#apply-studio").click();
  await page.locator("#search").fill("park");
  await page.getByRole("button", { name: "Park", exact: true }).click();
  await expect(page.locator("#detail-title")).toHaveText("Park");
  await expect(page.locator("#fields")).not.toContainText("Original note");
  // The choice can be changed later from the source's menu.
  await page.locator("#close").click();
  await page.locator("#search").fill("");
  await sourceMenu(page, "Survey", "Records and details");
  await expect(page.locator("#studio-records .detail-fields")).toHaveCount(1);
  await page.locator("#studio-x").click();
  const pending = page.waitForEvent("download");
  await mapMenu(page, "Export map file");
  const saved = JSON.parse(await readFile(await (await pending).path(), "utf8"));
  const survey = saved.sources.find(item => item.dataset.title === "Survey").dataset;
  expect(survey.details.visibleFields).not.toContain("note");
  expect(survey.records.rows["0"].note).toBe("Original note");
  expect(survey.data.features[0].properties.note).toBe("Original note");
});
