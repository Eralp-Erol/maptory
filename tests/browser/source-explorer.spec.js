import { test, expect } from "@playwright/test";
import { freeCenter } from "./map-center.js";
import { openLayer, openSource, sourceMenu } from "./helpers.js";

const source = (id, title, offset, lead) => ({
  id,
  dataset: {
    format: "maptory",
    version: 1,
    id: "survey",
    title,
    data: {
      type: "FeatureCollection",
      features: [
        ["shared", "Cedar", "Tree", "north"],
        ["row-2", "Pine", "Tree", "south"],
        ["row-3", "Cedar bench", "Bench", "south"],
      ].map(([id, name, kind, team], index) => ({
        type: "Feature",
        id,
        geometry: { type: "Point", coordinates: [offset + index / 4, 0] },
        properties: { name: title + " " + name, kind, team },
      })),
    },
    layers: [{ id: "points", label: "Points", geometry: "Point", style: { color: "#287a71", size: 8 } }],
    filters: [{ field: "kind", label: "Kind" }, { field: "team", label: "Team" }],
    details: {
      titleField: "name",
      fields: [{ field: "kind", label: "Kind" }],
      related: [{
        field: "team", table: "teams", label: "Team", titleField: "name",
        fields: [{ field: "lead", label: "Lead" }],
      }],
    },
    records: { teams: {
      north: { name: title + " North", lead },
      south: { name: title + " South", lead },
    } },
  },
});

const workspace = {
  format: "maptory-workspace",
  version: 1,
  revision: 0,
  groups: [],
  sources: [source("alpha", "Alpha", 0, "Ada"), source("beta", "Beta", 40, "Deniz")],
};

const openWorkspace = page => page.locator("#file").setInputFiles({
  name: "surveys.maptory.json",
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify(workspace)),
});
const search = page => page.locator("#search");
const kind = page => page.getByRole("combobox", { name: "Kind", exact: true });
const count = page => page.locator("#count");
const shape = (page, source, id) => page.locator(`#map [data-key='${JSON.stringify([source, id])}']`);
// Opens a source's only layer, where its filters and related-record groups are; others close first, so the
// filters on screen are this source's.
const choose = async (page, title) => {
  await page.locator("#collapse-all").click();
  await openSource(page, title);
  await openLayer(page, "Points");
};
const withoutWebGL = page => page.addInitScript(() => {
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    if (type.includes("webgl")) return null;
    return getContext.call(this, type, ...args);
  };
});

test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
});

test("each source keeps its own filters, one search covers every source, and Undo brings a removed source's filters back", async ({ page }) => {
  await withoutWebGL(page);
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toBeEnabled();
  await openWorkspace(page);
  await expect(page.locator(".source-name")).toHaveText(["Beta", "Alpha"]);
  const north = page.locator("#groups .group-row", { hasText: / North$/ });
  const south = page.locator("#groups .group-row", { hasText: / South$/ });

  await choose(page, "Alpha");
  await kind(page).selectOption("Tree");
  // Group rows are pressed while shown; pressing one hides that group.
  await south.click();
  await expect(count(page)).toHaveText("4 / 6");
  await expect(shape(page, "alpha", "shared")).toHaveCount(1);
  await expect(shape(page, "alpha", "row-2")).toHaveCount(0);
  await expect(shape(page, "beta", "shared")).toHaveCount(1);

  await choose(page, "Beta");
  await expect(kind(page)).toHaveValue("");
  await kind(page).selectOption("Bench");
  await north.click();
  await expect(count(page)).toHaveText("2 / 6");
  await expect(shape(page, "beta", "row-3")).toHaveCount(1);
  await expect(shape(page, "alpha", "shared")).toHaveCount(1);
  await expect(page.locator("#filter-strip-text")).toHaveText("4 filters on · Beta, Alpha");

  await choose(page, "Alpha");
  await expect(kind(page)).toHaveValue("Tree");
  await expect(south).toHaveAttribute("aria-pressed", "false");
  await expect(north).toHaveAttribute("aria-pressed", "true");

  // One search narrows every source on top of its own filters.
  await page.locator("#filter-strip").getByRole("button", { name: "Clear" }).click();
  await expect(count(page)).toHaveText("6 / 6");
  await search(page).fill("Cedar");
  await expect(count(page)).toHaveText("4 / 6");
  await expect(page.locator("#search-results .result-group")).toHaveText(["Points · Beta", "Points · Alpha"]);
  await search(page).fill("");

  await choose(page, "Beta");
  await kind(page).selectOption("Bench");
  await expect(count(page)).toHaveText("4 / 6");
  await sourceMenu(page, "Beta", "Remove");
  await expect(count(page)).toHaveText("3 / 3");
  await page.locator("#notice").getByRole("button", { name: "Undo" }).click();
  await expect(count(page)).toHaveText("4 / 6");
  await choose(page, "Beta");
  await expect(kind(page)).toHaveValue("Bench");

  // Opening the map file again starts without filters.
  await openWorkspace(page);
  await expect(count(page)).toHaveText("6 / 6");
  await expect(page.locator("#filter-strip")).toBeHidden();
});

test("selects the rendered record from the correct source with colliding IDs and opens it in the list", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toBeEnabled();
  await openWorkspace(page);
  await expect(page.locator(".source-name")).toHaveText(["Beta", "Alpha"]);
  const canvas = page.locator("canvas.maplibregl-canvas");
  const clickCentered = async (name, lead) => {
    await expect(async () => {
      await canvas.click({ position: await freeCenter(page) });
      await expect(page.locator("#detail-title")).toHaveText(name, { timeout: 500 });
      await expect(page.locator("#fields")).toContainText(lead);
    }).toPass({ timeout: 8000 });
    await page.locator("#close").click();
  };
  // Each source shows only its Cedar tree; one source at a time is shown and zoomed to.
  for (const title of ["Alpha", "Beta"]) {
    await choose(page, title);
    await kind(page).selectOption("Tree");
  }
  const only = async (title, text) => {
    const other = title === "Alpha" ? "Beta" : "Alpha";
    await page.getByRole("checkbox", { name: `${title}: show the source` }).check();
    await page.getByRole("checkbox", { name: `${other}: show the source` }).uncheck();
    await search(page).fill(text);
    await expect(count(page)).toHaveText("1 / 6");
    await page.locator("#fit").click();
  };

  await only("Alpha", "Cedar");
  await clickCentered("Alpha Cedar", "Ada");
  // The picked record's source and layer open in the list.
  await search(page).fill("");
  await expect(page.locator(".source-expand", { hasText: "Alpha" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".source-item", { hasText: "Alpha" }).locator(".layer-open", { hasText: "Points" })).toHaveAttribute("aria-expanded", "true");

  await only("Beta", "Cedar");
  await clickCentered("Beta Cedar", "Deniz");
  await search(page).fill("");
  // The picked record's source opens too; the one opened before stays open.
  await expect(page.locator(".source-expand", { hasText: "Beta" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".source-expand", { hasText: "Alpha" })).toHaveAttribute("aria-expanded", "true");
  await only("Alpha", "Cedar");
  await clickCentered("Alpha Cedar", "Ada");
});
