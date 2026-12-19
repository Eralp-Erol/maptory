import test from "node:test";
import assert from "node:assert/strict";
import { applyRules, checkRules, columnProfile, dmsValue } from "../src/column-rules.js";
import { repairDataset, repairedCsv } from "../src/repair.js";
import { tableDataset } from "../src/table-import.js";
import { checkRepair } from "../src/assistant-contract.js";

const rows = [
  { name: "Kız Kulesi", latitude: "41,0211", longitude: "29,0041", city: "istanbul " },
  { name: "Anıtkabir", latitude: `39°55'31"N`, longitude: `32°50'14"E`, city: "Ankara" },
  { name: "Swapped", latitude: "27.1428", longitude: "38.4237", city: "izmir" },
  { name: "With units", latitude: "40.1885 °", longitude: "29.0610 deg", city: "Bursa" },
  { name: "Empty", latitude: "", longitude: "", city: "Bursa" },
];
const table = () => tableDataset("Places", rows, { title: "name", lat: "latitude", lon: "longitude" });

test("degree-minute-second text becomes decimal degrees, hemisphere letters included", () => {
  assert.equal(dmsValue(`39°55'31"N`), "39.925278");
  assert.equal(dmsValue(`32°50'14"E`), "32.837222");
  assert.equal(dmsValue(`33°51'S`), "-33.85");
  assert.equal(dmsValue("G 33 51 00"), "-33.85", "the Turkish compass letter G is south");
  assert.equal(dmsValue("41.0082"), null, "a plain decimal is not DMS");
  assert.equal(dmsValue("Kadıköy 12"), null);
  assert.equal(dmsValue(`41°75'N`), null, "minutes must be under 60");
});

test("rules are checked against the columns and report each rule's rows and examples", () => {
  const fields = ["name", "latitude", "longitude", "city"], mapping = { lat: "latitude", lon: "longitude" };
  assert.throws(() => checkRules([{ rule: "rm -rf", column: "name" }], fields, mapping), /Unknown column rule/);
  assert.throws(() => checkRules([{ rule: "dms", column: "none" }], fields, mapping), /Column not found/);
  assert.throws(() => checkRules([{ rule: "replace", column: "city", replacements: [] }], fields, mapping), /1–200/);
  const rules = checkRules([
    { rule: "decimal-comma", column: "latitude" }, { rule: "decimal-comma", column: "longitude" },
    { rule: "dms", column: "latitude" }, { rule: "dms", column: "longitude" },
    { rule: "swap-lat-lon" },
    { rule: "trim-unit", column: "latitude" }, { rule: "trim-unit", column: "longitude" }, { rule: "trim-unit", column: "city" },
    { rule: "replace", column: "city", replacements: [{ from: "istanbul", to: "İstanbul" }, { from: "izmir", to: "İzmir" }] },
  ], fields, mapping);
  const source = Object.fromEntries(rows.map((row, i) => [String(i), row]));
  const { rows: out, previews } = applyRules(source, rules);
  assert.deepEqual(Object.values(out).map(row => [row.latitude, row.longitude, row.city]), [
    ["41.0211", "29.0041", "İstanbul"], ["39.925278", "32.837222", "Ankara"], ["27.1428", "38.4237", "İzmir"],
    ["40.1885", "29.0610", "Bursa"], ["", "", "Bursa"],
  ]);
  assert.equal(source["0"].latitude, "41,0211", "the input rows are untouched");
  assert.deepEqual(previews.map(preview => preview.rows), [1, 1, 2, 1, 0, 0, 1, 1, 2]);
  assert.deepEqual(previews[4].examples, [], "swap finds nothing: izmir's latitude 27 is in range");
  assert.deepEqual(previews[8].examples.map(example => example.after), ["İstanbul", "İzmir"]);
});

test("a repair with rules keeps every old value with its rule, and edits still fix single cells", () => {
  const dataset = table();
  const repaired = repairDataset(dataset, {
    rules: [{ rule: "decimal-comma", column: "latitude" }, { rule: "decimal-comma", column: "longitude" }, { rule: "dms", column: "latitude" }, { rule: "dms", column: "longitude" }],
    edits: [{ row: "0", column: "latitude", value: "41.02112", reason: "by hand" }, { row: "2", column: "latitude", value: "38.4237", reason: "swapped" }, { row: "2", column: "longitude", value: "27.1428", reason: "swapped" }],
  });
  const repairs = repaired.metadata.assistantRepairs;
  assert.deepEqual(repairs.find(repair => repair.row === "0" && repair.column === "latitude"),
    { row: "0", column: "latitude", before: "41,0211", after: "41.02112", reason: "Turn decimal commas into points · by hand", rule: "decimal-comma" });
  assert.equal(repairs.filter(repair => repair.rule).length, 5);
  assert.equal(repaired.data.features.length, 3);
  assert.deepEqual(repaired.rulePreviews.map(preview => preview.rows), [1, 1, 2, 1]);
  assert.ok(!Object.keys(repaired).includes("rulePreviews"), "previews are never stored");
  assert.match(repairedCsv(repaired).split("\n")[1], /latitude: 41,0211 → 41\.02112/);

  const project = { revision: 1, sources: [{ id: "s", dataset }] };
  const checked = checkRepair({ type: "repair", source: "s", rules: [{ rule: "dms", column: "latitude", reason: "DMS" }, { rule: "dms", column: "longitude", reason: "DMS" }] }, project, 1);
  assert.equal(checked.ruleCells, 3, "the degree sign in \"40.1885 °\" counts as DMS too");
  assert.equal(checked.edits, 0);
  assert.equal(checked.rules[0].label, "Convert degrees-minutes-seconds to decimal degrees (latitude)");
  assert.deepEqual([checked.before, checked.after], [1, 2]);
});

test("the column profile counts value kinds over every row", () => {
  const source = Object.fromEntries(rows.map((row, i) => [String(i), row]));
  const [lat, , city] = columnProfile(source, ["latitude", "longitude", "city"]);
  assert.deepEqual({ ...lat, top: undefined }, { column: "latitude", values: 5, blank: 1, decimal: 1, decimalComma: 1, dms: 2,
    latitudeRange: 1, longitudeOnly: 0, outOfRange: 0, withUnit: 0, padded: 0, distinct: 4, top: undefined });
  assert.equal(city.padded, 1);
  assert.deepEqual(city.top[0], { value: "Bursa", count: 2 });
});
