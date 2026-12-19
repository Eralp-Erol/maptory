import { test, expect } from "@playwright/test";
import { mapMenu } from "./helpers.js";

const point = (id, title, coordinates) => ({
  format: "maptory", version: 1, id, title,
  data: { type: "FeatureCollection", features: [{ type: "Feature", id: title, properties: { title }, geometry: { type: "Point", coordinates } }] },
  layers: [{ id: title, label: title, geometry: "Point", style: { color: "#287a71" } }],
  filters: [],
  details: { titleField: "title", fields: [] },
});
const workspaceFile = () => ({
  name: "pair.maptory.json", mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify({
    format: "maptory-workspace", version: 1, revision: 0, groups: [],
    sources: [
      { id: "north", dataset: point("north", "North", [29, 41]) },
      { id: "south", dataset: point("south", "South", [30, 37]) },
    ],
  })),
});

test("opening a map file asks first, can export, and is undoable", async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", r => r.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await mapMenu(page, "Open map file…");
  const confirm = page.locator("#open-confirm");
  await expect(confirm).toBeVisible();
  const download = page.waitForEvent("download");
  await page.locator("#open-export").click();
  expect((await download).suggestedFilename()).toBe("sample-rail.maptory.json");
  await page.locator("#open-cancel").click();
  await expect(confirm).toBeHidden();
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");

  await mapMenu(page, "Open map file…");
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#open-replace").click();
  await (await chooser).setFiles(workspaceFile());
  await expect(page.locator("#workspace-name")).toHaveText("Untitled map");
  await expect(page.locator(".source-name")).toHaveText(["South", "North"]);
  await expect(page.locator("#count-all")).toHaveText("2");
  await expect(page.locator("#search")).toHaveAttribute("placeholder", "Search layers and records");

  const pair = page.waitForEvent("download");
  await mapMenu(page, "Export map file");
  expect((await pair).suggestedFilename()).toMatch(/^maptory-map-\d{4}-\d{2}-\d{2}\.maptory\.json$/);

  await expect(page.locator("#undo-studio")).toBeEnabled();
  await page.locator("#undo-studio").click();
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await expect(page.locator(".source-name")).toHaveText(["Sample rail systems"]);

  // A named map is exported under its name.
  await mapMenu(page, "Rename");
  await page.getByRole("textbox", { name: "Map name" }).fill("Coast pair");
  await page.getByRole("textbox", { name: "Map name" }).press("Enter");
  const named = page.waitForEvent("download");
  await mapMenu(page, "Export map file");
  expect((await named).suggestedFilename()).toBe("Coast-pair.maptory.json");
});
