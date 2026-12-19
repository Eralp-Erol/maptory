import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validate } from "../src/dataset.js";
import { select, bounds, symbolColor } from "../src/query.js";

const raw = JSON.parse(
  readFileSync(
    new URL("./fixtures/sample-rail.maptory.json", import.meta.url),
  ),
);
const dataset = validate(raw);
const enabled = new Set(dataset.layers.map((l) => l.id));
const row = (type, coordinates, id = 0) => ({
  type: "Feature",
  id,
  properties: {},
  geometry: { type, coordinates },
});
const geo = (features) => ({ type: "FeatureCollection", features });
const ring = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 0],
];
test("imports and queries all six geometries and preserves original coordinate dimensions", () => {
  const features = [
    row("Point", [0, 0, 19]),
    row(
      "MultiPoint",
      [
        [0, 0],
        [1, 1],
      ],
      1,
    ),
    row("LineString", ring, 2),
    row("MultiLineString", [ring], 3),
    row("Polygon", [ring], 4),
    row("MultiPolygon", [[ring]], 5),
  ];
  const d = validate(geo(features));
  assert.deepEqual(d.data.features, features);
  assert.deepEqual(bounds(features), [
    [0, 0],
    [1, 1],
  ]);
  assert.equal(
    select(d, new Set(["LineString"]), new Map(), "").result.length,
    2,
  );
  assert.deepEqual(validate(JSON.parse(JSON.stringify(d))), d);
});
test("rejects invalid coordinates, rings, package versions, duplicate IDs and unresolved record references", () => {
  for (const f of [
    row("Point", [540, 60]),
    row("MultiLineString", [[[0, 0]]]),
    row("Polygon", [
      [
        [0, 0],
        [1, 1],
        [2, 2],
        [3, 3],
      ],
    ]),
  ])
    assert.throws(() => validate(geo([f])));
  assert.throws(() =>
    validate(geo([row("Point", [0, 0]), row("Point", [0, 0])])),
  );
  assert.throws(() => validate({ ...dataset, version: 2 }));
  assert.throws(
    () => validate({ ...dataset, records: { routes: {} } }),
    /relationship/,
  );
  assert.throws(
    () =>
      validate({
        ...dataset,
        layers: [{ ...dataset.layers[0], style: { color: "red" } }],
      }),
    /color/,
  );
});
test("selects across layers, city, route and case folding, Turkish dotted capital I included", () => {
  const route = dataset.data.features.find((f) => f.properties.name === "Central Interchange").properties.routeRefs[0];
  const facets = new Map([
    ["cities", new Set(["İstanbul"])],
    ["routeRefs", new Set([route])],
  ]);
  const r = select(dataset, new Set(["stops"]), facets, "CENTRAL interchange").result;
  assert.ok(r.some((f) => f.properties.name === "Central Interchange"));
  assert.ok(
    r.every(
      (f) =>
        f.geometry.type === "Point" && f.properties.routeRefs.includes(route),
    ),
  );
  const stations = (search) => select(dataset, new Set(["stops"]), new Map(), search).result.length;
  assert.ok(stations("istanbul") > 0);
  assert.equal(stations("İSTANBUL"), stations("istanbul"), "İ folds to i");
  assert.equal(select(dataset, new Set(), facets, "").result.length, 0);
  assert.equal(select(dataset, enabled, new Map(), "").result.length, 1791);
  assert.equal(
    symbolColor(r[0], {
      color: "#000000",
      colorField: "name",
      colors: { "Central Interchange": "#007755" },
    }),
    "#007755",
  );
});
test("estimate markers saved under the old Turkish property name are migrated", () => {
  const point = row("Point", [29, 41]);
  point.properties = { title: "A", "maptory:konum": "tahmini" };
  const old = {
    format: "maptory",
    version: 1,
    id: "old",
    title: "Old estimates",
    layers: [
      { id: "estimated", label: "Estimated", geometry: "Point", where: { field: "maptory:konum", values: ["tahmini"] }, style: { color: "#287a71" } },
    ],
    data: geo([point]),
    filters: [],
    details: { titleField: "title", fields: [] },
  };
  const d = validate(old);
  assert.deepEqual(d.data.features[0].properties, { title: "A", "maptory:location": "estimated" });
  assert.deepEqual(d.layers[0].where, { field: "maptory:location", values: ["estimated"] });
  assert.equal(select(d, new Set(["estimated"]), new Map(), "", { hideEstimates: true }).result.length, 0);
  assert.equal(old.data.features[0].properties["maptory:konum"], "tahmini", "the input is untouched");
});
test("prototype import preserves filter configuration and the original input", () => {
  const f = row("LineString", ring);
  f.properties = { status: "proposed" };
  const old = {
    version: 1,
    title: "Archive",
    data: geo([f]),
    style: { dashBy: { field: "status", values: { proposed: "dot" } } },
  };
  const d = validate(old);
  assert.equal(
    select(d, new Set(["line-dot"]), new Map(), "").result.length,
    1,
  );
  assert.deepEqual(old.data.features[0].properties, { status: "proposed" });
});
