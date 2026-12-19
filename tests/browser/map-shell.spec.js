import { test, expect } from "@playwright/test";

test("keeps shell controls over a full-viewport map and restores focus after panel dismissal", async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#title")).toHaveText("Sample rail systems");

  const map = page.locator("#map");
  const explorer = page.locator("#explorer");
  const nav = page.getByRole("navigation", { name: "File and view" });
  expect(await map.boundingBox()).toEqual({ x: 0, y: 0, width: 1200, height: 800 });
  const dock = await nav.boundingBox();
  expect(dock.width).toBe(400);
  expect(dock.y + dock.height).toBeLessThan(800);
  expect((await explorer.boundingBox()).width).toBe(272);
  await expect(explorer).toHaveCSS("backdrop-filter", "blur(24px)");

  const browse = page.locator("#browse");
  await explorer.getByRole("button", { name: "Close the data explorer" }).click();
  await expect(explorer).toBeHidden();
  await expect(browse).toBeFocused();
  await browse.press("Enter");
  await expect(explorer).toBeVisible();

  const layers = page.locator("#layer-panel");
  const toggle = page.locator("#toggle-layers");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(layers.getByRole("button", { name: "Close layers" })).toBeFocused();
  const panel = await layers.boundingBox();
  expect(panel.y + panel.height).toBeLessThan((await toggle.boundingBox()).y);
  expect(await layers.locator(".layer-scroll").evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(layers).toBeHidden();
  await expect(toggle).toBeFocused();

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
  await expect(explorer).toHaveCSS("background-color", "rgba(26, 26, 29, 0.95)");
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
  await expect(page.locator("#title")).toHaveText("Sample rail systems");
  const explorer = await page.locator("#explorer").boundingBox();
  await page.locator("#fit").click();
  expect((await shapesBox(page)).left).toBeGreaterThanOrEqual(explorer.x + explorer.width);

  await page.locator("#search").fill("Eastbank");
  await expect(page.locator("#results")).toHaveAttribute("open", "");
  const first = page.locator(".result").first();
  await expect(first.locator(".result-meta")).not.toBeEmpty();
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

test("mobile attribution clears the panel row and the detail sheet owns the lower area", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator("#title")).toHaveText("Sample rail systems");
  const row = await page.locator(".map-panel-actions").boundingBox();
  const attribution = await page.locator(".maplibregl-ctrl-attrib").boundingBox();
  expect(attribution.y + attribution.height).toBeLessThanOrEqual(row.y);

  await page.locator("#browse").click();
  await page.locator("#search").fill("central interchange");
  await page.locator(".result").first().click();
  await expect(page.locator("#detail")).toBeVisible();
  await expect(page.locator(".map-panel-actions")).toBeHidden();
  const sheet = await page.locator("#detail").boundingBox();
  const dock = await page.getByRole("navigation", { name: "File and view" }).boundingBox();
  expect(sheet.y + sheet.height).toBeLessThanOrEqual(dock.y);
  await page.locator("#close").click();
  await expect(page.locator(".map-panel-actions")).toBeVisible();
});
