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

test("opening a map file opens it as a new map and keeps the previous one in the map menu", async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", r => r.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");

  const chooser = page.waitForEvent("filechooser");
  await mapMenu(page, "Open map file…");
  await expect(page.locator("#open-confirm")).toBeHidden();
  await (await chooser).setFiles(workspaceFile());
  await expect(page.locator("#workspace-name")).toHaveText("Untitled map");
  await expect(page.locator(".source-name")).toHaveText(["South", "North"]);
  await expect(page.locator("#count-all")).toHaveText("2");
  await expect(page.locator("#search")).toHaveAttribute("placeholder", "Search layers and records");
  await expect(page.locator("#notice")).toContainText("Opened Untitled map as a new map. Sample rail systems is saved in the map menu.");
  // Undo belongs to the map it was made in.
  await expect(page.locator("#undo-studio")).toBeDisabled();

  const pair = page.waitForEvent("download");
  await mapMenu(page, "Export map file");
  expect((await pair).suggestedFilename()).toMatch(/^maptory-map-\d{4}-\d{2}-\d{2}\.maptory\.json$/);

  await page.locator("#workspace-name").click();
  await page.locator("#map-list").getByRole("menuitemradio", { name: /Sample rail systems/ }).click();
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
