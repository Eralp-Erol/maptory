import { test, expect } from "@playwright/test";

test("keeps shell controls over a full-viewport map and restores focus after panel dismissal", async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");

  const map = page.locator("#map");
  const explorer = page.locator("#explorer");
  const nav = page.getByRole("navigation", { name: "Panels" });
  expect(await map.boundingBox()).toEqual({ x: 0, y: 0, width: 1200, height: 800 });
  // The panel toggles for Data and the assistant sit at the bottom right, under the panels they open.
  const dock = await nav.boundingBox();
  expect(dock.x + dock.width).toBe(1188);
  expect(dock.y + dock.height).toBeLessThan(800);
  expect((await explorer.boundingBox()).width).toBe(320);
  await expect(explorer).toHaveCSS("backdrop-filter", "none");
  await expect(explorer).toHaveCSS("border-top-width", "0px");

  // Layers is a toggle under the logo; the panel opens under it, and Esc inside the panel closes it.
  const toggle = page.locator("#toggle-layers");
  const brand = await page.locator(".brand").boundingBox();
  expect((await toggle.boundingBox()).y).toBeGreaterThan(brand.y + brand.height);
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect((await explorer.boundingBox()).y).toBeGreaterThan((await toggle.boundingBox()).y);
  await toggle.click();
  await expect(explorer).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.press("Enter");
  await expect(explorer).toBeVisible();
  // The head and foot stay put while the list between them scrolls.
  const head = await page.locator("#panel-head").boundingBox();
  const foot = await page.locator("#panel-foot").boundingBox();
  const panel = await explorer.boundingBox();
  expect(head.y).toBeLessThan(panel.y + 20);
  expect(foot.y + foot.height).toBeGreaterThan(panel.y + panel.height - 2);
  await page.locator("#search").focus();
  await page.keyboard.press("Escape");
  await expect(explorer).toBeHidden();
  await expect(toggle).toBeFocused();
  await toggle.click();
  const browse = toggle;

  await page.setViewportSize({ width: 320, height: 700 });
  await expect(explorer).toBeHidden();
  await expect(browse).toHaveAttribute("aria-expanded", "false");
  await browse.click();
  await expect(explorer).toBeVisible();
  expect(await map.boundingBox()).toEqual({ x: 0, y: 0, width: 320, height: 700 });
  const mobileDock = await nav.boundingBox();
  expect(mobileDock.x).toBeGreaterThan(0);
  expect(mobileDock.x + mobileDock.width).toBeLessThan(320);
  await page.getByRole("button", { name: "Dark theme" }).click();
  await expect(page.locator("html")).toHaveClass("dark");
  await expect(explorer).toHaveCSS("background-color", "rgb(26, 26, 29)");
});

const withoutWebGL = page => page.addInitScript(() => {
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    if (type.includes("webgl")) return null;
    return getContext.call(this, type, ...args);
  };
});
const shapesBox = page => page.locator("#map svg > [data-key]").evaluateAll(items => {
  const boxes = items.map(item => item.getBoundingClientRect()).filter(box => box.width || box.height);
  return { left: Math.min(...boxes.map(b => b.left)), right: Math.max(...boxes.map(b => b.right)) };
});

test("fits results beside the floating explorer and highlights the selected record", async ({ page }) => {
  await withoutWebGL(page);
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  const explorer = await page.locator("#explorer").boundingBox();
  await page.locator("#fit-workspace").click();
  expect((await shapesBox(page)).left).toBeGreaterThanOrEqual(explorer.x + explorer.width);

  await page.locator("#search").fill("Eastbank");
  const first = page.locator("#search-results .result").first();
  await expect(first.locator(".result-dot")).toHaveCount(1);
  await first.click();
  await expect(page.locator("#detail")).toBeVisible();
  await expect(page.locator("#map .fallback-selection")).toHaveCount(1);
  const detail = await page.locator("#detail").boundingBox();
  const selection = await page.locator("#map .fallback-selection").boundingBox();
  expect(selection.x).toBeGreaterThanOrEqual(explorer.x + explorer.width);
  expect(selection.x + selection.width).toBeLessThanOrEqual(detail.x);
  await page.locator("#close").click();
  await expect(page.locator("#map .fallback-selection")).toHaveCount(0);
});

test("on a phone the Layers toggle joins the dock, attribution clears it and the detail sheet owns the lower area", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  const dock = page.getByRole("navigation", { name: "Panels" });
  await expect(dock.locator("#toggle-layers")).toBeVisible();
  await expect(page.locator("#explorer")).toBeHidden();
  const bar = await dock.boundingBox();
  const attribution = await page.locator(".maplibregl-ctrl-attrib").boundingBox();
  expect(attribution.y + attribution.height).toBeLessThanOrEqual(bar.y);

  await page.locator("#toggle-layers").click();
  await page.locator("#search").fill("central interchange");
  await page.locator(".result").first().click();
  await expect(page.locator("#detail")).toBeVisible();
  await expect(page.locator(".maplibregl-ctrl-attrib")).toBeHidden();
  const sheet = await page.locator("#detail").boundingBox();
  expect(sheet.y + sheet.height).toBeLessThanOrEqual(bar.y);
  await page.locator("#close").click();
  await expect(page.locator(".maplibregl-ctrl-attrib")).toBeVisible();

  // Back on a wide screen the pills return above the map.
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.locator(".panel-toggles #toggle-layers")).toBeVisible();
});

test("phone sheets change height from the handle by tap, keys and drag, and a drag down closes them", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  const panel = page.locator("#explorer");
  await page.locator("#toggle-layers").click();
  const handle = panel.locator(".bottom-sheet-handle");
  await expect(handle).toHaveAccessibleName("Layers: half height. Change the height");
  const half = (await panel.boundingBox()).height;
  await handle.click();
  await expect(handle).toHaveAccessibleName("Layers: full height. Change the height");
  await expect.poll(async () => (await panel.boundingBox()).height).toBeGreaterThan(half + 100);
  await handle.press("ArrowDown");
  await handle.press("ArrowDown");
  await expect(handle).toHaveAccessibleName("Layers: low. Change the height");
  await expect.poll(async () => (await panel.boundingBox()).height).toBeLessThan(half);
  await handle.press("ArrowUp");
  await expect(handle).toHaveAccessibleName("Layers: half height. Change the height");

  // Dragged up past the middle it settles at full height; dragged far down it closes.
  await expect.poll(async () => Math.round((await panel.boundingBox()).height)).toBe(Math.round(half));
  const box = await handle.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 260, { steps: 6 });
  await page.mouse.up();
  await expect(handle).toHaveAccessibleName("Layers: full height. Change the height");
  const top = await handle.boundingBox();
  await page.mouse.move(x, top.y + top.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, 830, { steps: 8 });
  await page.mouse.up();
  await expect(panel).toBeHidden();
  await expect(page.locator("#toggle-layers")).toBeFocused();
});

