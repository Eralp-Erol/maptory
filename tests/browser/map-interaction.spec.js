import { test, expect } from "@playwright/test";
import { freeCenter } from "./map-center.js";
import { addFiles } from "./helpers.js";

const open = async (page, features) =>
  page.locator("#file").setInputFiles({
    name: "spots.geojson",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ type: "FeatureCollection", features })),
  });
const point = (id, coordinates) => ({ type: "Feature", id, geometry: { type: "Point", coordinates }, properties: { name: id } });
const area = {
  type: "Feature",
  id: "Area",
  geometry: { type: "Polygon", coordinates: [[[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]]] },
  properties: { name: "Area" },
};

test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
});

test("hover shows the title, overlapping points ask which one, and a pin wins over the area under it", async ({ page }) => {
  await open(page, [area, point("Alpha", [0, 0]), point("Beta", [0, 0])]);
  await expect(page.locator("#count")).toHaveText("3 / 3");
  const canvas = page.locator("canvas.maplibregl-canvas");
  const center = await freeCenter(page);

  await expect(async () => {
    await page.mouse.move(center.x, center.y);
    await expect(page.locator("#map-tip")).toContainText("+1 more", { timeout: 500 });
  }).toPass({ timeout: 8000 });
  expect(await canvas.evaluate(node => node.style.cursor)).toBe("pointer");

  await canvas.click({ position: center });
  const detail = page.locator("#detail");
  await expect(page.locator("#detail-title")).toHaveText("2 records here");
  await expect(detail.locator(".pick-list .result")).toHaveCount(2);
  await expect(detail.locator(".pick-list .result").first()).toBeFocused();
  await detail.getByRole("button", { name: /^Beta/ }).click();
  await expect(page.locator("#detail-title")).toHaveText("Beta");
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();

  // Away from the pins, the area opens directly.
  await canvas.click({ position: { x: center.x + 40, y: center.y + 30 } });
  await expect(page.locator("#detail-title")).toHaveText("Area");
  await page.mouse.move(5, 5);
  await expect(page.locator("#map-tip")).toBeHidden();
});

test("a source added through Review is announced, brought into view and can be undone from the notice", async ({ page }) => {
  await addFiles(page, {
    name: "cafes.csv", mimeType: "text/csv",
    buffer: Buffer.from("Name,Latitude,Longitude\nCafe A,64.1,-21.9\nCafe B,64.2,-21.8\n"),
  });
  await page.locator("#apply-studio").click();
  const notice = page.locator("#notice");
  await expect(notice).toContainText("Added cafes · 2 records on the map.");
  await notice.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".source-name")).toHaveText(["Sample rail systems"]);
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
});
