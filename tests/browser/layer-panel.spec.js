import { test, expect } from "@playwright/test";
import { mapMenu, openLayer, openSource, sourceMenu } from "./helpers.js";
import { readFile } from "node:fs/promises";

const source = (id, title, offset, label) => ({
  id,
  dataset: {
    format: "maptory",
    version: 1,
    id: "survey-" + id,
    title,
    data: {
      type: "FeatureCollection",
      features: [
        ["shared", "Cedar", "Tree"],
        ["row-2", "Pine", "Tree"],
        ["row-3", "Cedar bench", "Bench"],
      ].map(([key, name, kind], index) => ({
        type: "Feature",
        id: key,
        geometry: { type: "Point", coordinates: [offset + index / 4, 0] },
        properties: { name: title + " " + name, kind },
      })),
    },
    layers: [{ id: "points", label, geometry: "Point", style: { color: "#287a71", size: 8 } }],
    filters: [{ field: "kind", label: "Kind" }],
    details: { titleField: "name", fields: [{ field: "kind", label: "Kind" }] },
  },
});
const surveys = {
  format: "maptory-workspace",
  version: 1,
  revision: 0,
  groups: [],
  sources: [source("alpha", "Alpha", 0, "Alpha points"), source("beta", "Beta", 2, "Beta points")],
};
const openWorkspace = (page, workspace = surveys) => page.locator("#file").setInputFiles({
  name: "surveys.maptory.json",
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify(workspace)),
});
// Range inputs can't be typed into; set the value and fire the events a drag fires.
const slide = (input, value) => input.evaluate((node, next) => {
  node.value = String(next);
  node.dispatchEvent(new Event("input", { bubbles: true }));
  node.dispatchEvent(new Event("change", { bubbles: true }));
}, value);
const names = page => page.locator(".source-name");

test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await openWorkspace(page);
  // The list runs in drawing order: Beta, added last, is drawn on top.
  await expect(names(page)).toHaveText(["Beta", "Alpha"]);
});

test("sources are collapsed rows; several open at once, and its layers hide, restyle with Undo and change order", async ({ page }) => {
  await expect(page.locator("#workspace-name")).toHaveText("Untitled map");
  await expect(page.locator(".source-expand").first()).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".layer-row")).toHaveCount(0);
  await expect(page.locator(".source-expand", { hasText: "Alpha" })).toContainText("1");
  await openSource(page, "Alpha");
  await expect(page.locator(".layer-row")).toHaveCount(1);
  await openSource(page, "Beta");
  // Several sources stay open at once; closing one leaves the other open.
  await expect(page.locator(".source-expand", { hasText: "Alpha" })).toHaveAttribute("aria-expanded", "true");
  await page.locator(".source-expand", { hasText: "Beta" }).click();
  await expect(page.locator(".source-expand", { hasText: "Beta" })).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".source-expand", { hasText: "Alpha" })).toHaveAttribute("aria-expanded", "true");
  const alpha = page.locator(".source-item", { hasText: "Alpha" });

  await alpha.getByRole("checkbox", { name: "Alpha points", exact: true }).uncheck();
  await expect(page.locator("#count")).toHaveText("3 / 6");
  await expect(page.locator("#count-visible")).toHaveText("1");
  await alpha.getByRole("checkbox", { name: "Alpha points", exact: true }).check();
  await expect(page.locator("#count")).toHaveText("6 / 6");
  // The whole source has its own eye.
  await alpha.getByRole("checkbox", { name: "Alpha: show the source" }).uncheck();
  await expect(page.locator("#count")).toHaveText("3 / 6");
  await expect(alpha.locator(".source-row")).toHaveClass(/dim/);
  await alpha.getByRole("checkbox", { name: "Alpha: show the source" }).check();

  const options = alpha.getByRole("button", { name: "Alpha points: layer options" });
  await options.click();
  await expect(options).toHaveAttribute("aria-expanded", "true");
  const swatch = alpha.locator(".layer-open .swatch");
  await slide(page.getByLabel("Opacity"), 0.5);
  await expect(swatch).toHaveCSS("opacity", "0.5");
  // The options stay open after the change is saved.
  await expect(page.getByLabel("Opacity")).toHaveValue("0.5");
  // A click outside, on Undo here, closes the options like any popover.
  await page.locator("#undo-studio").click();
  await expect(swatch).toHaveCSS("opacity", "1");
  await expect(options).toHaveAttribute("aria-expanded", "false");

  // Open options stay open while a change redraws the list.
  await openLayer(page, "Alpha points");
  await options.click();
  await expect(page.getByLabel("Opacity")).toHaveValue("1");
  await page.getByLabel("Colour by").selectOption("kind");
  // The open layer shows its colour key with the number of records for each value.
  await expect(page.locator(".layer-body .key-label")).toHaveText(["Bench", "Tree"]);
  await expect(page.locator(".layer-body .key-count")).toHaveText(["1", "2"]);
  const colours = await page.locator(".layer-body .layer-key .swatch").evaluateAll(nodes => nodes.map(node => node.style.getPropertyValue("--swatch")));
  expect(new Set(colours).size).toBe(2);
  await page.locator("#undo-studio").click();
  await expect(page.locator(".layer-body .layer-key")).toHaveCount(0);

  await options.click();
  await page.getByRole("button", { name: "Alpha points: draw above the next layer" }).click();
  await expect(page.locator("#notice")).toContainText("Alpha points is now drawn above Beta points.");
  // The list follows the drawing order.
  await expect(names(page)).toHaveText(["Alpha", "Beta"]);
  await page.getByRole("button", { name: "Alpha points: draw above the next layer" }).click();
  await expect(page.locator("#notice")).toContainText("Alpha points is already drawn on top.");

  await page.locator("#collapse-all").click();
  await expect(page.locator(".source-expand[aria-expanded=true]")).toHaveCount(0);
});

test("a filter shows in the open layer, as a mark on its source and in the strip, and Clear removes them all", async ({ page }) => {
  await openSource(page, "Alpha");
  const filters = page.getByRole("button", { name: "Alpha points: filters" });
  await filters.click();
  await expect(page.locator("#filters select").first()).toBeFocused();
  await page.locator("#filters select").first().selectOption("Bench");
  await expect(page.locator("#count")).toHaveText("4 / 6");
  await expect(page.locator(".filter-chip")).toHaveText(["Kind: Bench"]);
  await expect(page.getByRole("button", { name: "Alpha points: filters" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".source-item", { hasText: "Alpha" }).locator(".filter-mark")).toHaveCount(1);
  await expect(page.locator("#filter-strip-text")).toHaveText("1 filter on · Alpha");
  await expect(page.locator("#count-filtered")).toHaveText("1");

  // The views narrow the list; their counts say how many sources each holds.
  await page.locator(".list-view[data-view=filtered]").click();
  await expect(names(page)).toHaveText(["Alpha"]);
  await page.locator(".source-item", { hasText: "Alpha" }).getByRole("checkbox", { name: "Alpha: show the source" }).uncheck();
  await page.locator(".list-view[data-view=visible]").click();
  await expect(names(page)).toHaveText(["Beta"]);
  await expect(page.locator("#count-visible")).toHaveText("1");
  await page.locator(".list-view[data-view=all]").click();
  await page.locator(".source-item", { hasText: "Alpha" }).getByRole("checkbox", { name: "Alpha: show the source" }).check();

  await page.getByRole("button", { name: "Remove the filter Kind: Bench" }).click();
  await expect(page.locator("#count")).toHaveText("6 / 6");
  await expect(page.locator("#filter-strip")).toBeHidden();
  await page.locator("#filters select").first().selectOption("Tree");
  await openSource(page, "Beta");
  await page.getByRole("button", { name: "Beta points: filters" }).click();
  await page.locator("#filters select").first().selectOption("Tree");
  await expect(page.locator("#filter-strip-text")).toHaveText("2 filters on · Beta, Alpha");
  await expect(page.locator("#count")).toHaveText("4 / 6");
  await page.locator("#clear-filters").click();
  await expect(page.locator("#count")).toHaveText("6 / 6");
  await expect(page.locator("#filter-strip")).toBeHidden();
  await expect(page.locator(".filter-mark")).toHaveCount(0);
});

test("one search finds layers by name and records in every source, grouped by layer", async ({ page }) => {
  await page.locator("#search").fill("beta");
  const results = page.locator("#search-results");
  await expect(results.locator(".search-layer")).toHaveCount(1);
  await expect(results.locator(".search-layer")).toContainText("Beta points");
  // With more than one source, each group also names its source.
  await expect(results.locator(".result-group")).toHaveText(["Beta points · Beta"]);
  await expect(results.locator(".result")).toHaveCount(3);
  await expect(page.locator("#count")).toHaveText("3 / 6");
  // A layer found by name opens in the list.
  await results.getByRole("button", { name: "Beta points, Beta: show in the list" }).click();
  await expect(page.locator("#search")).toHaveValue("");
  await expect(page.locator(".source-expand", { hasText: "Beta" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".layer-open", { hasText: "Beta points" })).toHaveAttribute("aria-expanded", "true");

  await page.locator("#search").fill("cedar");
  await expect(page.locator("#count")).toHaveText("4 / 6");
  await expect(results.locator(".search-layer")).toHaveCount(0);
  await expect(results.locator(".result-group")).toContainText(["Beta points", "Alpha points"]);
  await page.getByRole("button", { name: "Beta Cedar", exact: true }).click();
  await expect(page.locator("#detail-title")).toHaveText("Beta Cedar");
  await page.locator("#close").click();

  await page.locator("#search").fill("nothing like this");
  await expect(page.locator("#no-results")).toHaveText("No layers or records match “nothing like this”.");
  await page.locator("#clear-explorer").click();
  await expect(page.locator("#search")).toHaveValue("");
  await expect(page.locator("#search")).toBeFocused();
  await expect(names(page)).toHaveText(["Beta", "Alpha"]);
});

test("long result groups show three rows and load more on request", async ({ page }) => {
  const many = source("many", "Many", 4, "Many points");
  many.dataset.data.features = Array.from({ length: 30 }, (_, index) => ({
    type: "Feature", id: "m" + index, geometry: { type: "Point", coordinates: [4 + index / 100, 1] },
    properties: { name: "Spot " + index, kind: "Tree" },
  }));
  await openWorkspace(page, { ...surveys, sources: [many] });
  await page.locator("#search").fill("spot");
  await expect(page.locator("#search-results .result")).toHaveCount(3);
  await page.getByRole("button", { name: "+27 more in Many points" }).click();
  await expect(page.locator("#search-results .result")).toHaveCount(23);
  await expect(page.locator("#search-results .result").nth(3)).toBeFocused();
  await page.getByRole("button", { name: "+7 more in Many points" }).click();
  await expect(page.locator("#search-results .result")).toHaveCount(30);
});

test("a source's menu shows only it, moves, renames and removes it, each with Undo", async ({ page }) => {
  await sourceMenu(page, "Alpha", "Show only this");
  await expect(page.locator("#solo-strip-text")).toHaveText("Showing only Alpha");
  await expect(page.locator("#count")).toHaveText("3 / 6");
  await expect(page.locator(".source-item", { hasText: "Beta" }).locator(".source-row")).toHaveClass(/dim/);
  await page.locator("#show-all-again").click();
  await expect(page.locator("#solo-strip")).toBeHidden();
  await expect(page.locator("#count")).toHaveText("6 / 6");

  await sourceMenu(page, "Alpha", "Move up");
  await expect(names(page)).toHaveText(["Alpha", "Beta"]);
  await expect(page.locator("#notice")).toContainText("Alpha is now drawn above Beta.");
  // The ⋯ button keeps focus after a menu item; Move up is then disabled for the top source.
  await expect(page.getByRole("button", { name: "Alpha: source options" })).toBeFocused();
  await page.getByRole("button", { name: "Alpha: source options" }).click();
  await expect(page.locator("#source-menu").getByRole("menuitem", { name: "Move up" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.locator("#notice").getByRole("button", { name: "Undo" }).click();
  await expect(names(page)).toHaveText(["Beta", "Alpha"]);

  // The grip reorders from the keyboard too.
  await page.getByRole("button", { name: "Move Alpha" }).focus();
  await page.keyboard.press("ArrowUp");
  await expect(names(page)).toHaveText(["Alpha", "Beta"]);
  await expect(page.getByRole("button", { name: "Move Alpha" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(names(page)).toHaveText(["Beta", "Alpha"]);

  await sourceMenu(page, "Beta", "Rename");
  const rename = page.getByRole("textbox", { name: "Source name" });
  await expect(rename).toBeFocused();
  await rename.fill("Gamma");
  await rename.press("Escape");
  await expect(names(page)).toHaveText(["Beta", "Alpha"]);
  await sourceMenu(page, "Beta", "Rename");
  await rename.fill("  Gamma  survey ");
  await rename.press("Enter");
  await expect(names(page)).toHaveText(["Gamma survey", "Alpha"]);
  await expect(page.locator(".source-expand", { hasText: "Gamma survey" })).toBeFocused();
  await page.locator("#undo-studio").click();
  await expect(names(page)).toHaveText(["Beta", "Alpha"]);

  await sourceMenu(page, "Beta", "Remove");
  await expect(names(page)).toHaveText(["Alpha"]);
  await expect(page.locator("#notice")).toContainText("Removed Beta.");
  await page.locator("#notice").getByRole("button", { name: "Undo" }).click();
  await expect(names(page)).toHaveText(["Beta", "Alpha"]);
});

test("a source dragged by its grip moves to where it is dropped", async ({ page }) => {
  const extra = source("gamma", "Gamma", 4, "Gamma points");
  await openWorkspace(page, { ...surveys, sources: [...surveys.sources, extra] });
  await expect(names(page)).toHaveText(["Gamma", "Beta", "Alpha"]);
  const grip = await page.getByRole("button", { name: "Move Alpha" }).boundingBox();
  const target = await page.locator(".source-item", { hasText: "Gamma" }).boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, target.y + 6, { steps: 6 });
  await expect(page.locator(".source-item", { hasText: "Gamma" })).toHaveClass(/drop-before/);
  await page.mouse.up();
  await expect(names(page)).toHaveText(["Alpha", "Gamma", "Beta"]);
  await expect(page.locator("#notice")).toContainText("Alpha is now drawn above Gamma.");
  // Without moving, the grip opens the source like its row does.
  await page.getByRole("button", { name: "Move Beta" }).click();
  await expect(page.locator(".source-expand", { hasText: "Beta" })).toHaveAttribute("aria-expanded", "true");
});

test("the map name is renamed from its menu, undone, kept after a reload and in the exported file", async ({ page }) => {
  const name = page.locator("#workspace-name");
  await expect(name).toHaveText("Untitled map");
  await expect(page).toHaveTitle("Untitled map · maptory");
  await mapMenu(page, "Rename");
  const input = page.getByRole("textbox", { name: "Map name" });
  await expect(input).toBeFocused();
  await input.fill("Park survey");
  await input.press("Escape");
  await expect(name).toHaveText("Untitled map");

  await mapMenu(page, "Rename");
  await input.fill("Park survey");
  await input.press("Enter");
  await expect(name).toHaveText("Park survey");
  await expect(name).toBeFocused();
  await expect(page).toHaveTitle("Park survey · maptory");
  await page.locator("#undo-studio").click();
  await expect(name).toHaveText("Untitled map");

  await mapMenu(page, "Rename");
  await input.fill("  Park   survey  ");
  await input.press("Enter");
  await expect(name).toHaveText("Park survey");
  await page.reload();
  await expect(name).toHaveText("Park survey");

  const pending = page.waitForEvent("download");
  await mapMenu(page, "Export map file");
  const saved = JSON.parse(await readFile(await (await pending).path(), "utf8"));
  expect(saved.title).toBe("Park survey");
  await openWorkspace(page, { ...surveys, title: "Imported name" });
  await expect(name).toHaveText("Imported name");
  await openWorkspace(page, { ...surveys, title: 42 });
  await expect(page.locator("#error")).toContainText("Invalid workspace title.");
});

test("New map keeps the old map in the menu and starts an empty one that says how to start", async ({ page }) => {
  await mapMenu(page, "New map");
  await expect(page.locator("#workspace-name")).toHaveText("Empty map");
  await expect(page.locator("#empty-workspace")).toBeVisible();
  await expect(page.locator("#empty-workspace h2")).toHaveText("Your map is empty");
  await expect(page.locator("#add-data-panel")).toBeVisible();
  await expect(page.locator("#example-maps button").first()).toBeVisible();
  await expect(page.locator("#panel-head")).toBeHidden();
  await page.locator("#workspace-name").click();
  await expect(page.locator("#map-menu").getByRole("menuitem", { name: "New map" })).toBeDisabled();
  await expect(page.locator("#map-menu").getByRole("menuitem", { name: "Export map file" })).toBeDisabled();
  // The previous map waits in the menu and opens again with its sources.
  await page.locator("#map-list").getByRole("menuitemradio", { name: /Untitled map/ }).click();
  await expect(names(page)).toHaveText(["Beta", "Alpha"]);
  await expect(page.locator("#empty-workspace")).toBeHidden();
});

test("on a phone every control in the panel, menus and dock is at least 44 px", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const small = () => page.evaluate(() => [...document.querySelectorAll("button, select, input, summary, a[href]")]
    .filter(node => {
      const box = node.getBoundingClientRect();
      if (!box.width || !box.height || node.closest("[hidden]")) return false;
      // An eye switch is a transparent checkbox over its 44 px mark; the source credit is a text link.
      if (node.classList.contains("source-credit")) return false;
      return box.width < 44 || box.height < 44;
    })
    .map(node => `${node.tagName.toLowerCase()} ${node.id || node.ariaLabel || node.textContent.trim().slice(0, 24)}`));
  await page.locator("#toggle-layers").click();
  await openSource(page, "Alpha");
  await openLayer(page, "Alpha points");
  await page.locator("#filters select").first().selectOption("Tree");
  expect(await small()).toEqual([]);
  await page.getByRole("button", { name: "Alpha: source options" }).click();
  expect(await small()).toEqual([]);
  await page.keyboard.press("Escape");
  await page.locator("#search").fill("cedar");
  expect(await small()).toEqual([]);
});

test("layer options and source menus open beside the panel, and rise above the dock on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  const name = await page.locator(".workspace-name").boundingBox();
  expect(Math.abs(name.x + name.width / 2 - 600)).toBeLessThanOrEqual(2);
  const brand = await page.locator(".brand").boundingBox();
  expect(Math.abs(name.y + name.height / 2 - (brand.y + brand.height / 2))).toBeLessThanOrEqual(3);

  await openSource(page, "Alpha");
  const more = page.getByRole("button", { name: "Alpha points: layer options" });
  await more.click();
  const options = page.getByRole("dialog", { name: "Alpha points: layer options" });
  await expect(options).toBeVisible();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  const panel = await page.locator("#explorer").boundingBox();
  const box = await options.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(panel.x + panel.width);
  await options.getByLabel("Point size").fill("14");
  await options.getByLabel("Point size").dispatchEvent("change");
  await expect(page.getByRole("dialog", { name: "Alpha points: layer options" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(options).toBeHidden();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#explorer")).toBeVisible();
  await page.getByRole("button", { name: "Beta: source options" }).click();
  const menu = page.locator("#source-menu");
  await expect(menu).toBeVisible();
  expect((await menu.boundingBox()).x).toBeGreaterThanOrEqual(panel.x + panel.width);
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 390, height: 844 });
  if (!(await page.locator("#explorer").isVisible())) await page.locator("#toggle-layers").click();
  await page.getByRole("button", { name: "Beta: source options" }).click();
  await expect(menu).toBeVisible();
  const dock = await page.getByRole("navigation", { name: "Panels" }).boundingBox();
  const rect = await menu.boundingBox();
  expect(rect.y + rect.height).toBeLessThanOrEqual(dock.y + 1);
  expect(rect.width).toBeGreaterThan(340);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
});
