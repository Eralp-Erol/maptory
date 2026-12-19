import { test, expect } from "@playwright/test";
import { addFiles, mapMenu, openSource, sourceMenu } from "./helpers.js";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const example = name => fileURLToPath(new URL("../fixtures/" + name + ".maptory.json", import.meta.url));

test("Metro, province polygons and roads coexist and round-trip", async ({ page }, testInfo) => {
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  // Isolate dataset rendering from external basemap availability.
  await page.route("https://tiles.openfreemap.org/**", r => r.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await expect(page.locator("#count")).toHaveText("1,791 / 1,791");
  await addFiles(page, [example("turkey-provinces"), example("turkey-roads")]);
  await expect(page.locator("#studio-status")).toContainText("2 sources");
  await expect(page.locator("#studio-records > section h3")).toHaveText(["Turkey · Provinces", "Turkey · Main roads"]);
  await expect(page.locator("#studio-records")).toContainText("81 on the map");
  await page.locator("#apply-studio").click();
  const sources = page.locator(".source-name");
  await expect(sources).toHaveCount(3);
  await expect(page.locator("#count-all")).toHaveText("3");
  await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
  await expect(page.locator("#count")).toHaveText("2,026 / 2,026");
  await page.locator("#fit-workspace").click();
  await page.waitForTimeout(1000);
  await page.screenshot({path: testInfo.outputPath("three-sources.png")});
  // Only this committed, non-personal fixture is reported in CI logs.
  // Chunked JPEG allows the read-only chat connector to inspect the preview.
  if (process.env.CI) {
    const jpeg = (await page.screenshot({type: "jpeg", quality: 55})).toString("base64");
    const chunks = jpeg.match(/.{1,1800}/g) || [];
    console.log("MAPTORY_PREVIEW_BEGIN " + chunks.length);
    for (const [index, chunk] of chunks.entries()) console.log("MAPTORY_PREVIEW_CHUNK " + index + " " + chunk);
    console.log("MAPTORY_PREVIEW_END");
  }
  // Visibility is a live control in the Layers list.
  await openSource(page, "Turkey · Main roads");
  const motorways = page.locator("#layers").getByRole("checkbox", {name: "Main roads", exact: true});
  await motorways.uncheck();
  await expect(page.locator("#count")).toHaveText("1,928 / 2,026");
  await motorways.check();
  await expect(page.locator("#count")).toHaveText("2,026 / 2,026");
  const pending = page.waitForEvent("download");
  await mapMenu(page, "Export map file");
  const savedPath = await (await pending).path();
  const saved = JSON.parse(await readFile(savedPath, "utf8"));
  expect(saved.format).toBe("maptory-workspace");
  expect(saved.sources.map(s => s.dataset.data.features.length)).toEqual([1791,81,154]);
  await page.locator("#file").setInputFiles(savedPath);
  await expect(sources).toHaveCount(3);
  expect(errors).toEqual([]);
});

test("the list covers every source and a source moved up or down redraws, exports, undoes and reopens", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type.includes("webgl")) return null;
      return getContext.call(this, type, ...args);
    };
  });
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  const dataset = (type, coordinates, title) => ({
    format: "maptory", version: 1, id: title, title,
    data: { type: "FeatureCollection", features: [{
      type: "Feature", id: title, geometry: { type, coordinates }, properties: { title },
    }] },
    layers: [{ id: title, label: title, geometry: type, style: { color: "#287a71" } }],
    filters: [],
    details: { titleField: "title", fields: [] },
  });
  const workspace = {
    format: "maptory-workspace", version: 1, revision: 0, groups: [],
    sources: [
      { id: "pin", dataset: dataset("Point", [0, 0], "Pin") },
      { id: "area", dataset: dataset("Polygon", [[[-1,-1], [1,-1], [1,1], [-1,1], [-1,-1]]], "Area") },
    ],
  };
  await page.locator("#file").setInputFiles({
    name: "stack.maptory.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(workspace)),
  });
  const names = page.locator(".source-name");

  const shapes = page.locator("#map svg > [data-key]");
  const order = () => shapes.evaluateAll(items => items.map(item => item.localName));
  expect(await order()).toEqual(["path", "circle"]);
  // An opened map file comes into view whole, not just its first source.
  const map = page.locator("#map svg");
  const opened = await map.getAttribute("viewBox");
  expect(Number(opened.split(" ")[2])).toBeGreaterThan(2);
  await page.locator("#fit-workspace").focus();
  await page.keyboard.press("Enter");
  expect(await map.getAttribute("viewBox")).toBe(opened);
  await page.locator("#toggle-layers").click();
  // Points are drawn over areas, so the pin leads the list.
  await expect(names).toHaveText(["Pin", "Area"]);
  const panel = page.locator("#explorer");
  const areaSource = panel.getByRole("checkbox", { name: "Area: show the source", exact: true });
  await expect(panel.getByRole("checkbox", { name: "Pin: show the source", exact: true })).toBeVisible();
  await areaSource.uncheck();
  expect(await order()).toEqual(["circle"]);
  await openSource(page, "Area");
  await expect(panel.getByRole("checkbox", { name: "Area", exact: true })).toBeChecked();
  await areaSource.check();

  await sourceMenu(page, "Area", "Move up");
  await expect(names).toHaveText(["Area", "Pin"]);
  expect(await order()).toEqual(["circle", "path"]);
  const pending = page.waitForEvent("download");
  await mapMenu(page, "Export map file");
  const exported = await (await pending).path();
  expect(JSON.parse(await readFile(exported, "utf8")).layerOrder).toEqual([
    JSON.stringify(["pin", "Pin"]), JSON.stringify(["area", "Area"]),
  ]);
  await page.locator("#undo-studio").click();
  expect(await order()).toEqual(["path", "circle"]);
  await expect(names).toHaveText(["Pin", "Area"]);
  await page.locator("#file").setInputFiles(exported);
  await expect.poll(order).toEqual(["circle", "path"]);
  await expect(names).toHaveText(["Area", "Pin"]);
});
