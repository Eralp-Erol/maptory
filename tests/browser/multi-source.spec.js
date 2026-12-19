import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const example = name => fileURLToPath(new URL("../fixtures/" + name + ".maptory.json", import.meta.url));

test("Metro, province polygons and roads coexist and round-trip", async ({ page }, testInfo) => {
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  // Isolate dataset rendering from external basemap availability.
  await page.route("https://tiles.openfreemap.org/**", r => r.abort());
  await page.goto("/");
  await expect(page.locator("#title")).toHaveText("Sample rail systems");
  await expect(page.locator("#count")).toHaveText("1,791 / 1,791");
  await page.locator("#studio-open").click();
  await page.locator("#studio-file").setInputFiles([
    example("turkey-provinces"), example("turkey-roads")
  ]);
  await expect(page.locator("#studio-status")).toContainText("2 sources");
  await expect(page.locator("#studio-layers")).toContainText("81 provinces");
  await expect(page.locator("#studio-layers")).toContainText("Main roads");
  await page.locator("#apply-studio").click();
  const sources = page.locator("#active-source");
  await expect(sources.locator("option")).toHaveCount(3);
  await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
  await sources.selectOption({label: "Turkey · Provinces"});
  await expect(page.locator("#count")).toHaveText("81 / 81");
  await sources.selectOption({label: "Turkey · Main roads"});
  await expect(page.locator("#count")).toHaveText("154 / 154");
  await page.locator("#fit").click();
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
  // Visibility is a live Layers control; Studio only edits structure.
  await sources.selectOption({label: "Turkey · Main roads"});
  await page.locator("#toggle-layers").click();
  const motorways = page.locator("#layers").getByRole("checkbox", {name: "Main roads", exact: true});
  await motorways.uncheck();
  await expect(page.locator("#count")).toHaveText("56 / 154");
  await motorways.check();
  await expect(page.locator("#count")).toHaveText("154 / 154");
  await page.getByLabel("Close layers").click();
  await page.locator("#studio-open").click();
  await expect(page.locator("#studio").getByRole("checkbox", {name: "Main roads", exact: true})).toHaveCount(0);
  await page.locator("#studio-cancel").click();
  const pending = page.waitForEvent("download");
  await page.locator("#export").click();
  const savedPath = await (await pending).path();
  const saved = JSON.parse(await readFile(savedPath, "utf8"));
  expect(saved.format).toBe("maptory-workspace");
  expect(saved.sources.map(s => s.dataset.data.features.length)).toEqual([1791,81,154]);
  await page.locator("#file").setInputFiles(savedPath);
  await expect(sources.locator("option")).toHaveCount(3);
  expect(errors).toEqual([]);
});

test("both layer controls cover every source and manual stack order previews, undoes and reopens", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type.includes("webgl")) return null;
      return getContext.call(this, type, ...args);
    };
  });
  await page.goto("/");
  await expect(page.locator("#title")).toHaveText("Sample rail systems");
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
  await expect(page.locator("#title")).toHaveText("Pin");

  const shapes = page.locator("#map svg > [data-key]");
  const order = () => shapes.evaluateAll(items => items.map(item => item.localName));
  expect(await order()).toEqual(["path", "circle"]);
  const map = page.locator("#map svg");
  const pinView = await map.getAttribute("viewBox");
  await page.locator("#fit-workspace").focus();
  await page.keyboard.press("Enter");
  expect(await map.getAttribute("viewBox")).not.toBe(pinView);
  const expanded = (await map.getAttribute("viewBox")).split(" ").map(Number);
  expect(expanded[2]).toBeGreaterThan(2);
  await page.locator("#browse").click();
  await expect(page.locator("#legend")).toContainText("Area");
  await expect(page.locator("#legend")).toContainText("Pin");
  await page.locator("#browse").click();
  await page.locator("#toggle-layers").click();
  const panel = page.locator("#layer-panel");
  const areaSource = panel.getByRole("checkbox", { name: "Area: show the source", exact: true });
  await expect(panel.getByRole("checkbox", { name: "Pin: show the source", exact: true })).toBeVisible();
  await areaSource.uncheck();
  expect(await order()).toEqual(["circle"]);
  await expect(panel.getByRole("checkbox", { name: "Area", exact: true })).toBeChecked();
  await areaSource.check();
  await panel.getByRole("button", { name: "Close layers" }).click();

  const studio = page.locator("#studio");
  const open = () => page.locator("#studio-open").click();
  const apply = () => page.locator("#apply-studio").click();
  const edit = async () => {
    await open();
    await page.locator("#studio-tab-layers").click();
    const stack = studio.locator("#studio-stack");
    if (await stack.getAttribute("open") === null) await stack.locator("summary").click();
    const forward = stack.getByRole("button", { name: "Area · Area: move forward", exact: true });
    await forward.focus();
    await page.keyboard.press("Enter");
    await expect(stack.getByRole("button", { name: "Area · Area: move back", exact: true })).toBeFocused();
    expect(await order()).toEqual(["circle", "path"]);
  };
  await edit();
  await studio.getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(order).toEqual(["path", "circle"]);
  await edit();
  await apply();
  expect(await order()).toEqual(["circle", "path"]);
  const pending = page.waitForEvent("download");
  await page.locator("#export").click();
  const exported = await (await pending).path();
  expect(JSON.parse(await readFile(exported, "utf8")).layerOrder).toEqual([
    JSON.stringify(["pin", "Pin"]), JSON.stringify(["area", "Area"]),
  ]);
  await page.locator("#undo-studio").click();
  expect(await order()).toEqual(["path", "circle"]);
  await page.locator("#file").setInputFiles(exported);
  await expect.poll(order).toEqual(["circle", "path"]);
});
