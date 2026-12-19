import { test, expect } from "@playwright/test";
import { mapMenu, openLayer, openSource } from "./helpers.js";
import { freeCenter } from "./map-center.js";
import { readFile } from "node:fs/promises";

const file = async (page, pkg) =>
  page.locator("#file").setInputFiles({
    name: "survey.maptory.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(pkg)),
  });
const ring = [
  [2, 2],
  [4, 2],
  [4, 4],
  [2, 2],
];
const geometries = [
  ["Point", [0, 0]],
  [
    "MultiPoint",
    [
      [-4, -3],
      [4, 3],
    ],
  ],
  [
    "LineString",
    [
      [-4, -4],
      [-3, -4],
    ],
  ],
  [
    "MultiLineString",
    [
      [
        [-4, 3],
        [-3, 4],
      ],
    ],
  ],
  ["Polygon", [ring]],
  ["MultiPolygon", [[ring]]],
];
const sample = {
  format: "maptory",
  version: 1,
  id: "field-survey",
  title: "Field survey",
  data: {
    type: "FeatureCollection",
    features: geometries.map(([type, coordinates], i) => ({
      type: "Feature",
      id: "s" + i,
      geometry: { type, coordinates },
      properties: {
        title: "Sample " + i,
        kind: i ? "Other" : "Observation",
        team: "north",
        color: "#7a1044",
      },
    })),
  },
  layers: [
    ["Polygon", "Sites"],
    ["LineString", "Transects"],
    ["Point", "Samples"],
  ].map(([geometry, label]) => ({
    geometry,
    label,
    id: label,
    style: { color: "#bb5533", colorField: "color", size: 8 },
  })),
  filters: [{ field: "kind", label: "Observation type" }],
  legend: [{ label: "Survey station", symbol: "dot", color: "#7a1044" }],
  details: {
    titleField: "title",
    fields: [{ field: "kind", label: "Classification" }],
    related: [
      {
        field: "team",
        table: "teams",
        label: "Field team",
        titleField: "name",
        fields: [{ field: "lead", label: "Coordinator" }],
      },
    ],
  },
  records: { teams: { north: { name: "North team", lead: "Ada" } } },
};
test.beforeEach(async ({ page }) => {
  // Exercise the real map renderer independently of tile-provider uptime.
  await page.route("https://tiles.openfreemap.org/**", (r) => r.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await expect(page.locator("#count")).toHaveText("1,791 / 1,791");
});
test("real route filters, record details, failed import and full export round trip", async ({
  page,
}) => {
  await page.setViewportSize({width:1024,height:1366});
  // The sample's own key sits in its source; its filters and line groups in an open layer.
  await openSource(page, "Sample rail systems");
  await expect(page.locator(".source-key")).toContainText("High-speed rail · 250 km/h");
  await openLayer(page, "Stations");
  await page
    .getByRole("combobox", { name: "City", exact: true })
    .selectOption("İstanbul");
  await page.getByText("Hide all", {exact:true}).click();
  await page.getByRole("button",{name:"M12 · İstanbul sample line",exact:true}).click();
  const onlyM12 = await page.locator("#count").textContent();
  const m4 = page.getByRole("button",{name:"M4 · İstanbul sample line",exact:true});
  await m4.click();
  await expect(page.locator("#count")).not.toHaveText(onlyM12);
  await m4.click();
  await expect(page.locator("#count")).toHaveText(onlyM12);
  await expect(page.locator("#count")).not.toHaveText("1,791 / 1,791");
  await page.locator("#search").fill("İstanbul");
  await page.locator(".result").first().click();
  await expect(page.locator("#fields")).toContainText("M12 · İstanbul sample line");
  await expect(page.locator("#fields")).toContainText("Sample Transit Co.");
  await page.keyboard.press("Escape");
  await page.locator("#search").fill("");
  await file(page, { ...sample, version: 99 });
  await expect(page.locator("#error")).toBeVisible();
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  const promise = page.waitForEvent("download");
  await mapMenu(page, "Export map file");
  const download = await promise;
  expect(download.suggestedFilename()).toBe("sample-rail.maptory.json");
  const path = await download.path();
  const saved = JSON.parse(await readFile(path));
  expect(saved.data.features).toHaveLength(1791);
  await page.locator("#file").setInputFiles(path);
  await expect(page.locator("#count")).toHaveText("1,791 / 1,791");
  await expect(page.locator("#error")).toBeHidden();
});
test("unrelated package generates its own layers, map hits, filters, legend and related details", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await file(page, sample);
  await expect(page.locator("#workspace-name")).toHaveText("Field survey");
  await expect(page.locator("#count")).toHaveText("6 / 6");
  await openSource(page, "Field survey");
  await expect(page.locator(".source-key")).toContainText("Survey station");
  await page.getByLabel("Sites", { exact: true }).uncheck();
  await expect(page.locator("#count")).toHaveText("4 / 6");
  await openLayer(page, "Transects");
  await expect(
    page.getByRole("combobox", { name: "City", exact: true }),
  ).toHaveCount(0);
  await page.getByLabel("Observation type").selectOption("Observation");
  await expect(page.locator("#count")).toHaveText("1 / 6");
  // A click during the fit animation would stop it short of the free map area.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator("#fit-workspace").click();
  const canvas = page.locator("canvas.maplibregl-canvas");
  await expect(canvas).toBeVisible();
  await expect(async () => {
    await canvas.click({ position: await freeCenter(page) });
    await expect(page.locator("#detail-title")).toHaveText("Sample 0", {
      timeout: 500,
    });
  }).toPass({ timeout: 8000 });
  await expect(page.locator("#fields")).toContainText("North team");
  await expect(page.locator("#fields")).toContainText("Ada");
  await page.keyboard.press("Escape");
  await page.locator("#theme").click();
  await expect(page.locator("html")).toHaveClass("dark");
  await expect(async () => {
    await canvas.click({ position: await freeCenter(page) });
    await expect(page.locator("#detail-title")).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 8000 });
  expect(errors).toEqual([]);
});
test("mobile explorer, search and detail sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("#explorer")).toBeHidden();
  await page.locator("#toggle-layers").click();
  await page.locator("#search").fill("central interchange");
  await page.locator(".result").first().click();
  await expect(page.locator("#detail")).toBeVisible();
  await expect(page.locator("#explorer")).toBeHidden();
  await expect(page.locator("#detail-title")).toContainText(/Central Interchange/i);
  await page.locator("#close").click();
  await expect(page.locator("#detail")).toBeHidden();
});

test("each of the six geometries can be opened by clicking its rendered shape", async ({
  page,
}) => {
  const shape = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
    [-1, -1],
  ];
  const cases = [
    ["Point", [0, 0]],
    ["MultiPoint", [[0, 0]]],
    [
      "LineString",
      [
        [-1, 0],
        [1, 0],
      ],
    ],
    [
      "MultiLineString",
      [
        [
          [-1, 0],
          [1, 0],
        ],
      ],
    ],
    ["Polygon", [shape]],
    ["MultiPolygon", [[shape]]],
  ];
  for (const [type, coordinates] of cases) {
    const f = {
      type: "Feature",
      id: type,
      geometry: { type, coordinates },
      properties: { name: type },
    };
    await file(page, { type: "FeatureCollection", features: [f] });
    await expect(page.locator("#count")).toHaveText("1 / 1");
    await expect(async () => {
      await page.locator("canvas.maplibregl-canvas").click({ position: await freeCenter(page) });
      await expect(page.locator("#detail-title")).toHaveText(type, {
        timeout: 500,
      });
    }).toPass({ timeout: 8000 });
    await page.locator("#close").click();
  }
});

test("failed renderer still shows selectable dataset geometry", async ({page}) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, ...args) {
      if (type.includes("webgl")) return null;
      return original.call(this,type,...args);
    };
  });
  await page.reload();
  await expect(page.locator("#notice")).toContainText("Basic map view");
  await file(page,sample);
  await expect(page.locator("#map svg circle").first()).toBeVisible();
  await page.locator('#map svg [data-key="s0"]').dispatchEvent("click");
  await expect(page.locator("#detail-title")).toHaveText("Sample 0");
});

test("previews portable layer styles in the fallback and explains empty filtered results", async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type.includes("webgl")) return null;
      return getContext.call(this, type, ...args);
    };
  });
  await page.reload();
  await expect(page.locator("#notice")).toContainText("Basic map view");
  await file(page, sample);
  await expect(page.locator("#workspace-name")).toHaveText("Field survey");
  await page.locator("#search").fill("no matching record");
  await expect(page.locator("#no-results")).toContainText("No layers or records match");
  await expect(page.locator("#fit-workspace")).toBeDisabled();
  await page.locator("#clear-explorer").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#search")).toBeFocused();
  await expect(page.locator("#no-results")).toBeHidden();
  await expect(page.locator("#count")).toHaveText("6 / 6");

  const line = page.locator('#map svg [data-key="s2"]');
  await expect(line).toHaveAttribute("stroke-width", "8");
  // Layer options change the map at once; Undo takes the change back.
  await openSource(page, "Field survey");
  await page.getByRole("button", { name: "Transects: layer options" }).click();
  const options = page.getByRole("dialog", { name: "Transects: layer options" });
  await options.getByLabel("Line width").fill("3");
  await options.getByLabel("Line width").dispatchEvent("change");
  await expect(line).toHaveAttribute("stroke-width", "3");
  await options.getByLabel("Opacity").evaluate(node => {
    node.value = "0.5";
    node.dispatchEvent(new Event("input", { bubbles: true }));
    node.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(line).toHaveAttribute("stroke-opacity", "0.5");
  await page.keyboard.press("Escape");
  const pending = page.waitForEvent("download");
  await mapMenu(page, "Export map file");
  const result = JSON.parse(await readFile(await (await pending).path(), "utf8"));
  expect(result.layers.find(layer => layer.id === "Transects").style).toMatchObject({ size: 3, opacity: 0.5 });
  // Undo takes back the last change, the opacity.
  await page.locator("#undo-studio").click();
  await expect(line).not.toHaveAttribute("stroke-opacity", "0.5");
  await expect(line).toHaveAttribute("stroke-width", "3");
});
