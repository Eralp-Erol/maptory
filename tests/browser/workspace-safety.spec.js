import { test, expect } from "@playwright/test";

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

test("opening a workspace asks first, can export, and is undoable", async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", r => r.abort());
  await page.goto("/");
  await expect(page.locator("#title")).toHaveText("Sample rail systems");
  await expect(page.locator("#open")).toHaveAccessibleName("Open workspace");

  await page.locator("#open").click();
  const confirm = page.locator("#open-confirm");
  await expect(confirm).toBeVisible();
  const download = page.waitForEvent("download");
  await page.locator("#open-export").click();
  expect((await download).suggestedFilename()).toBe("sample-rail.maptory.json");
  await page.locator("#open-cancel").click();
  await expect(confirm).toBeHidden();
  await expect(page.locator("#title")).toHaveText("Sample rail systems");

  await page.locator("#open").click();
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#open-replace").click();
  await (await chooser).setFiles(workspaceFile());
  await expect(page.locator("#title")).toHaveText("North");
  await expect(page.locator("#workspace-meta")).toHaveText("Workspace · 2 sources");
  await expect(page.locator("#source-picker")).toBeVisible();
  await expect(page.locator("#search")).toHaveAttribute("placeholder", 'Search "North"…');

  const pair = page.waitForEvent("download");
  await page.locator("#export").click();
  expect((await pair).suggestedFilename()).toMatch(/^maptory-workspace-\d{4}-\d{2}-\d{2}\.maptory\.json$/);

  await page.locator("#active-source").selectOption({ label: "South" });
  await expect(page.locator("#search")).toHaveAttribute("placeholder", 'Search "South"…');

  await expect(page.locator("#undo-studio")).toBeVisible();
  await page.locator("#undo-studio").click();
  await expect(page.locator("#title")).toHaveText("Sample rail systems");
  await expect(page.locator("#source-picker")).toBeHidden();
  await expect(page.locator("#search")).toHaveAttribute("placeholder", "Search the data…");
});
