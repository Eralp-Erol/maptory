import { test, expect } from "@playwright/test";
import { freeCenter } from "./map-center.js";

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
const choose = (page, id) => page.locator("#active-source").selectOption(id);
const search = page => page.locator("#search");
const kind = page => page.getByRole("combobox", { name: "Kind", exact: true });
const count = page => page.locator("#count");
const fit = page => page.locator("#fit").click();
const shape = (page, source, id) => page.locator(`#map [data-key='${JSON.stringify([source, id])}']`);

test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
});

test("restores each source's query controls and SVG view without changing other sources' matches", async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type.includes("webgl")) return null;
      return getContext.call(this, type, ...args);
    };
  });
  await page.goto("/");
  await expect(page.locator("#open")).toBeEnabled();
  await openWorkspace(page);
  await expect(page.locator("#title")).toHaveText("Alpha");
  const svg = page.locator("#map svg");
  const north = page.locator('#groups button[aria-label="north"]');
  const south = page.locator('#groups button[aria-label="south"]');
  const clickFacet = async button => {
    await page.locator("#toggle-layers").click();
    await button.click();
    await page.getByRole("button", { name: "Close layers", exact: true }).click();
  };

  await search(page).fill("Cedar");
  await kind(page).selectOption("Tree");
  await clickFacet(south);
  await expect(count(page)).toHaveText("1 / 3");
  await fit(page);
  const alphaView = await svg.getAttribute("viewBox");
  expect(alphaView).toBeTruthy();

  await choose(page, "beta");
  await expect(svg).toHaveAttribute("viewBox", alphaView);
  await expect(search(page)).toHaveValue("");
  await expect(count(page)).toHaveText("3 / 3");
  await expect(shape(page, "alpha", "shared")).toHaveCount(1);
  await expect(shape(page, "alpha", "row-2")).toHaveCount(0);
  await expect(shape(page, "alpha", "row-3")).toHaveCount(0);

  await search(page).fill("bench");
  await kind(page).selectOption("Bench");
  await clickFacet(north);
  await expect(count(page)).toHaveText("1 / 3");
  await fit(page);
  const betaView = await svg.getAttribute("viewBox");
  expect(betaView).not.toBe(alphaView);

  await choose(page, "alpha");
  await expect(svg).toHaveAttribute("viewBox", alphaView);
  await expect(search(page)).toHaveValue("Cedar");
  await expect(kind(page)).toHaveValue("Tree");
  await expect(north).toHaveAttribute("aria-pressed", "true");
  await expect(south).toHaveAttribute("aria-pressed", "false");
  await expect(shape(page, "beta", "shared")).toHaveCount(0);
  await expect(shape(page, "beta", "row-3")).toHaveCount(1);

  await choose(page, "beta");
  await expect(svg).toHaveAttribute("viewBox", betaView);
  await expect(search(page)).toHaveValue("bench");
  await expect(kind(page)).toHaveValue("Bench");
  await expect(north).toHaveAttribute("aria-pressed", "false");
  await expect(south).toHaveAttribute("aria-pressed", "true");
  await clickFacet(page.getByRole("button", { name: "Hide all", exact: true }));
  await expect(count(page)).toHaveText("0 / 3");
  await expect(page.locator("#fit")).toBeDisabled();
  await expect(svg).toHaveAttribute("viewBox", betaView);
  await choose(page, "alpha");
  await expect(count(page)).toHaveText("1 / 3");
  await choose(page, "beta");
  await expect(count(page)).toHaveText("0 / 3");
  await expect(south).toHaveAttribute("aria-pressed", "false");

  await page.locator("#studio-open").click();
  await page.getByRole("button", { name: "Beta: remove the source", exact: true }).click();
  await page.locator("#apply-studio").click();
  await expect(page.locator("#title")).toHaveText("Alpha");
  await page.locator("#undo-studio").click();
  await choose(page, "beta");
  await expect(search(page)).toHaveValue("bench");
  await expect(count(page)).toHaveText("0 / 3");
  await expect(svg).toHaveAttribute("viewBox", betaView);

  await openWorkspace(page);
  await expect(page.locator("#title")).toHaveText("Alpha");
  await expect(search(page)).toHaveValue("");
  await expect(count(page)).toHaveText("3 / 3");
});

test("selects the rendered record from the correct source with colliding IDs and keeps the click in view", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator("#open")).toBeEnabled();
  await openWorkspace(page);
  await expect(page.locator("#title")).toHaveText("Alpha");
  const canvas = page.locator("canvas.maplibregl-canvas");
  const clickCentered = async (name, lead) => {
    await expect(async () => {
      await canvas.click({ position: await freeCenter(page) });
      await expect(page.locator("#detail-title")).toHaveText(name, { timeout: 500 });
      await expect(page.locator("#fields")).toContainText(lead);
    }).toPass({ timeout: 8000 });
    await page.locator("#close").click();
  };

  await search(page).fill("Cedar");
  await kind(page).selectOption("Tree");
  await fit(page);
  await clickCentered("Alpha Cedar", "Ada");
  const scale = page.locator(".maplibregl-ctrl-scale");
  const fittedScale = await scale.innerText();
  // Zoom out around the fitted record so it stays under the free-area center.
  const center = await freeCenter(page);
  await page.mouse.move(center.x, center.y);
  await page.mouse.wheel(0, 600);
  await expect(scale).not.toHaveText(fittedScale);
  let alphaScale = await scale.innerText();
  await expect(async () => {
    const settled = await scale.innerText();
    const same = settled === alphaScale;
    alphaScale = settled;
    expect(same).toBe(true);
  }).toPass({ intervals: [300], timeout: 5000 });

  await choose(page, "beta");
  await expect(scale).toHaveText(alphaScale);
  await clickCentered("Alpha Cedar", "Ada");
  await expect(page.locator("#active-source")).toHaveValue("alpha");
  await expect(search(page)).toHaveValue("Cedar");
  await expect(kind(page)).toHaveValue("Tree");
  await clickCentered("Alpha Cedar", "Ada");

  await choose(page, "beta");
  await search(page).fill("Cedar");
  await kind(page).selectOption("Tree");
  await fit(page);
  await clickCentered("Beta Cedar", "Deniz");
  await choose(page, "alpha");
  await expect(scale).toHaveText(alphaScale);
  await clickCentered("Alpha Cedar", "Ada");
  await choose(page, "beta");
  await clickCentered("Beta Cedar", "Deniz");
});
