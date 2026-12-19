import { test, expect } from "@playwright/test";

const EOX = "https://tiles.maps.eox.at/**";

test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
});

test("the basemap switches between map, satellite and hybrid apart from the theme, and is remembered", async ({ page }) => {
  const imagery = [];
  await page.route(EOX, route => {
    imagery.push(route.request().url());
    return route.abort();
  });
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  const button = page.getByRole("button", { name: "Basemap: Map" });
  const menu = page.getByRole("menu", { name: "Basemap" });
  await button.click();
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitemradio", { name: "Map" })).toHaveAttribute("aria-checked", "true");
  // The menu starts on the current choice and opens to the left of the button, inside the window.
  await expect(menu.getByRole("menuitemradio", { name: "Map" })).toBeFocused();
  const box = await menu.boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual((await button.boundingBox()).x);
  await expect(menu).toContainText("Sentinel-2 cloudless 2025 by EOX");
  expect(imagery).toEqual([]);

  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect(page.getByRole("button", { name: "Basemap: Satellite" })).toBeFocused();
  await expect.poll(() => imagery.length).toBeGreaterThan(0);
  expect(imagery[0]).toMatch(/s2cloudless-2025_3857\/default\/g\/\d+\/\d+\/\d+\.jpg$/);
  await expect(page.locator(".maplibregl-ctrl-attrib")).toContainText("Sentinel-2 cloudless 2025");

  // The theme is a separate switch: the basemap stays satellite.
  await page.getByRole("button", { name: "Dark theme" }).click();
  await expect(page.locator("html")).toHaveClass("dark");
  await expect(page.getByRole("button", { name: "Basemap: Satellite" })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("button", { name: "Basemap: Satellite" })).toBeVisible();
  await page.getByRole("button", { name: "Basemap: Satellite" }).click();
  await menu.getByRole("menuitemradio", { name: "Hybrid" }).click();
  await expect(page.getByRole("button", { name: "Basemap: Hybrid" })).toBeVisible();
  await page.getByRole("button", { name: "Basemap: Hybrid" }).click();
  await menu.getByRole("menuitemradio", { name: "Map" }).click();
  await expect(page.getByRole("button", { name: "Basemap: Map" })).toBeVisible();
});

test("on a phone the basemap menu rises above the bar with 44 px choices", async ({ page }) => {
  await page.route(EOX, route => route.abort());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await page.getByRole("button", { name: "Basemap: Map" }).click();
  const menu = page.getByRole("menu", { name: "Basemap" });
  await expect(menu).toBeVisible();
  const dock = await page.getByRole("navigation", { name: "Panels" }).boundingBox();
  const rect = await menu.boundingBox();
  expect(rect.y + rect.height).toBeLessThanOrEqual(dock.y + 1);
  for (const item of await menu.getByRole("menuitemradio").all())
    expect((await item.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
});

test("the basic view without WebGL has no basemap to switch", async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type.includes("webgl")) return null;
      return getContext.call(this, type, ...args);
    };
  });
  await page.goto("/");
  await expect(page.locator("#notice")).toContainText("Basic map view");
  await expect(page.locator("#basemap")).toBeHidden();
});
