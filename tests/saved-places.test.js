import test from "node:test";
import assert from "node:assert/strict";
import { buildPackage, decide, fold, viewbox, ROUGH, VERIFIED } from "../tools/verify-saved-places.mjs";
import { withoutEstimates } from "../src/repair.js";
import { select } from "../src/query.js";
import { validate } from "../src/dataset.js";
import { workspace, checkWorkspace } from "../src/workspace.js";

const place = (id, name, coordinates, extra = {}) => ({ id, type: "Feature", geometry: { type: "Point", coordinates },
  properties: { name, coordinate_quality: ROUGH, primary_category: "Food", privacy: "Other lists", ...extra } });
const pkg = () => validate({
  format: "maptory", version: 1, id: "saved", title: "Saved places",
  metadata: { counts: { features: 4 } },
  data: { type: "FeatureCollection", features: [
    place("a", "Lale Ocakbaşı", [9.96, 53.55]),
    place("b", "Zum Alten Hof", [9.97, 53.56]),
    place("c", "Bir Konut", [11.9, 57.7], { privacy: "Personal list" }),
    place("d", "Pin", [10, 53.5], { coordinate_quality: "Dropped-pin coordinates" }),
  ] },
  records: { saved_entries: { s1: { title: "Lale Ocakbaşı" } } },
  layers: [{ id: "food", label: "Food", geometry: "Point", where: { field: "primary_category", values: ["Food"] }, style: { color: "#aa3300" } }],
  filters: [{ field: "coordinate_quality", label: "Coordinate quality", options: [{ value: "Dropped-pin coordinates", label: "Dropped-pin coordinates" }, { value: ROUGH, label: ROUGH }] }],
  details: { titleField: "name", fields: [{ field: "name", label: "Name" }] },
});
const candidate = (id, name, lat, lon, extra = {}) => ({ candidate: id, name, label: name + ", Hamburg", kind: "amenity/restaurant", address: {}, lat, lon, query: name, ...extra });

test("a place is verified only by a single same-named OpenStreetMap place nearby", () => {
  assert.equal(fold("Lövängsgatan 16"), "lovangsgatan 16");
  assert.equal(fold("İSTANBUL Kız Kulesi"), "istanbul kiz kulesi");
  assert.equal(decide(["Lale Ocakbaşı"], [candidate("node/1", "Lale Ocakbaşı", 53.55, 9.96)]).status, "verified");
  assert.equal(decide(["Lale Ocakbaşı"], [candidate("node/1", "Lale Kebap", 53.55, 9.96)]).status, "none");
  assert.equal(decide(["Lale Ocakbaşı"], []).reason, "no OpenStreetMap result nearby");
  const twins = [candidate("node/1", "Zum Alten Hof", 53.55, 9.96), candidate("node/2", "Zum Alten Hof", 53.6, 10)];
  assert.equal(decide(["Zum Alten Hof"], twins).status, "ambiguous");
  const same = [candidate("node/1", "Markthalle Nord", 53.5577, 9.9686), candidate("way/2", "Markthalle Nord", 53.5578, 9.9687)];
  assert.match(decide(["Markthalle Nord"], same).reason, /mapped more than once/);
  const english = candidate("node/3", "Stenhällar fornminne", 58.6, 11.3, { names: ["Stenhällar Rock Carvings"] });
  assert.equal(decide(["Stenhällar Rock Carvings"], [english]).status, "verified", "OpenStreetMap's other names count");
  const address = candidate("way/4", "", 57.68, 11.92, { address: { road: "Lövängsgatan", house_number: "16" } });
  assert.equal(decide(["Lövängsgatan 16"], [address]).status, "verified", "a street address matches a building");
  assert.match(decide(["Hamburg Bunker Nord"], [candidate("way/5", "Bunker Nord", 53.55, 9.97)]).reason, /partly matches/);
  assert.equal(decide(["Hamburg Cafe"], [candidate("node/6", "Cafe", 53.55, 9.97)]).status, "none", "a single generic word never matches partly");
  const stop = candidate("node/7", "Slotsby St.", 55.93, 12.3, { kind: "highway/bus_stop", names: ["Slotsby Castle bus"] });
  assert.equal(decide(["Slotsby Castle"], [stop]).status, "none", "a bus stop named after a place is not the place");
  const [west, south, east, north] = viewbox([10, 60]);
  assert.ok(Math.abs(north - south - 2 * 28 / 111.32) < 1e-9 && east - west > north - south, "the box widens with latitude");
});

test("the built package keeps exact pins, rings verified ones and lists the rest without a pin", () => {
  const source = pkg();
  const results = {
    a: { status: "verified", candidate: candidate("node/1", "Lale Ocakbaşı", 53.5501, 9.9602), reason: "name matches a single place" },
    b: { status: "ambiguous", reason: "2 OpenStreetMap places with this name nearby" },
  };
  const built = buildPackage(source, results);
  assert.equal(source.data.features.length, 4, "the source package is untouched");
  assert.deepEqual(built.data.features.map(f => [f.id, f.properties.coordinate_quality, f.properties["maptory:location"] ?? null]),
    [["a", VERIFIED, "estimated"], ["d", "Dropped-pin coordinates", null]]);
  assert.deepEqual(built.data.features[0].geometry.coordinates, [9.9602, 53.5501]);
  assert.deepEqual(built.metadata.assistantEstimates[0].previous, { lat: 53.55, lon: 9.96, method: "S2 cell from the Google feature id" });
  assert.deepEqual(Object.fromEntries(Object.entries(built.records.unlocated).map(([id, r]) => [id, r.location_reason])),
    { b: "2 OpenStreetMap places with this name nearby", c: "skipped (personal list)" });
  assert.deepEqual(built.records.saved_entries, source.records.saved_entries);
  assert.deepEqual(built.filters[0].options.map(o => o.value), ["Dropped-pin coordinates", VERIFIED]);
  assert.equal(built.metadata.counts.unlocated, 2);

  const { collections } = select(built, new Set(["food"]), new Map(), "");
  assert.deepEqual(collections.get("food").map(f => [f.properties.key, f.properties.estimated ?? false]), [["a", true], ["d", false]]);
  assert.equal(select(built, new Set(["food"]), new Map(), "", { hideEstimates: true }).collections.get("food").length, 1);

  const removed = withoutEstimates(built);
  assert.deepEqual(removed.data.features.map(f => f.id), ["d"]);
  assert.equal(removed.records.unlocated.a.location_status, "estimate removed");
  assert.equal(removed.records.unlocated.a["maptory:location"], undefined);
  assert.equal(removed.metadata.assistantEstimates, undefined);
  assert.deepEqual(removed.layers, built.layers, "category layers stay as they were");

  const project = workspace([built]);
  project.sources[0].showEstimates = false;
  checkWorkspace(project);
  project.sources[0].showEstimates = "no";
  assert.throws(() => checkWorkspace(project), /Invalid estimate visibility/);
});
