import test from "node:test";
import assert from "node:assert/strict";
import { readSource } from "../src/table-import.js";
import { repairDataset, repairedCsv, repairCounts } from "../src/repair.js";
import { checkRepair, workspaceBrief } from "../src/assistant-contract.js";
import { workspace } from "../src/workspace.js";
import { tableRows, listSources } from "../tools/assistant-data.mjs";

const csv = "Place,District,coord_n,coord_e\nModa Sahil,Kadıköy,40.9812,29.0247\nKaraköy,Beyoğlu,28.9772,41.0221\nKuzguncuk,Üskdar,\"41,0369\",29.0310\nBelgrad Ormanı,Sarıyer,,\n";

test("repairs change cells and the mapping, keep the file's values and row keys, and export as CSV", () => {
  const table = readSource("places.csv", csv);
  const repaired = repairDataset(table, {
    mapping: { lat: "coord_n", lon: "coord_e" },
    edits: [
      { row: "1", column: "coord_n", value: "41.0221", reason: "Latitude and longitude are swapped" },
      { row: "1", column: "coord_e", value: "28.9772", reason: "Latitude and longitude are swapped" },
      { row: "2", column: "coord_n", value: "41.0369", reason: "Decimal comma" },
      { row: "2", column: "District", value: "Üsküdar", reason: "Typo" },
      { row: "0", column: "Place", value: "Moda Sahil", reason: "Same value" },
    ],
  });
  assert.equal(table.records.rows["2"].coord_n, "41,0369", "the input is untouched");
  assert.equal(repaired.metadata.assistantRepairs.length, 4, "unchanged cells are not counted");
  assert.deepEqual(repaired.metadata.assistantRepairs[2], { row: "2", column: "coord_n", before: "41,0369", after: "41.0369", reason: "Decimal comma" });
  assert.deepEqual(repaired.data.features.map(feature => feature.id), ["0", "1", "2"]);
  assert.deepEqual(repaired.data.features[1].geometry.coordinates, [28.9772, 41.0221]);
  assert.deepEqual(repairCounts(table, repaired), { before: 0, after: 3, total: 4, estimates: 0 });
  assert.equal(repaired.id, table.id);

  const lines = repairedCsv(repaired).trim().split("\r\n");
  assert.equal(lines[0], "Place,District,coord_n,coord_e,maptory_fixes");
  assert.equal(lines[3], "Kuzguncuk,Üsküdar,41.0369,29.0310,\"coord_n: 41,0369 → 41.0369; District: Üskdar → Üsküdar\"");
  assert.equal(lines[4], "Belgrad Ormanı,Sarıyer,,,");
  assert.equal(readSource("x.csv", repairedCsv(repaired)).records.rows["2"].District, "Üsküdar", "the CSV reads back");

  assert.throws(() => repairDataset(table, { edits: [{ row: "9", column: "Place", value: "x" }] }), /Row not found/);
  assert.throws(() => repairDataset(table, { edits: [{ row: "0", column: "Nope", value: "x" }] }), /Column not found/);
  assert.throws(() => repairDataset(table, { edits: [{ row: "0", column: "Place", value: 4 }] }), /Invalid fixed value/);
  assert.throws(() => repairDataset(table, { edits: [{ row: "0", column: "Place", value: "a" }, { row: "0", column: "Place", value: "b" }] }), /fixed twice/);
  assert.throws(() => repairDataset(table, { mapping: { lat: "coord_n", lon: "coord_n" } }), /different columns/);
});

test("checkRepair targets the attached file without a revision, and applied tables by revision", () => {
  const project = workspace([readSource("old.csv", "Name,lat,lon\nA,41,29\nB,,\n")]);
  const attachment = { id: "att-1", name: "places.csv", pending: true, dataset: readSource("places.csv", csv) };
  const brief = workspaceBrief(project, attachment);
  assert.match(brief, /File attached to the panel "places.csv"/);
  assert.match(brief, /Attached file "places" id="att-1": 0 map records/);

  const result = checkRepair({ type: "repair", source: "att-1", lat: "coord_n", lon: "coord_e",
    edits: [{ row: "2", column: "coord_n", value: "41.0369", reason: "Decimal comma" }] }, project, project.revision + 5, attachment);
  assert.deepEqual([result.attached, result.edits, result.changedMapping, result.before, result.after, result.total], [true, 1, true, 0, 3, 4]);

  const source = project.sources[0];
  const applied = checkRepair({ type: "repair", source: source.id, edits: [{ row: "1", column: "lat", value: "41.1", reason: "r" }, { row: "1", column: "lon", value: "29.1", reason: "r" }] }, project, project.revision);
  assert.deepEqual([applied.attached, applied.before, applied.after], [false, 1, 2]);
  assert.throws(() => checkRepair({ type: "repair", source: source.id, edits: [] }, project, project.revision), /changes nothing/);
  assert.throws(() => checkRepair({ type: "repair", source: source.id, edits: [] }, project, project.revision + 1), /changed in the meantime/);

  const snapshot = { ...project, sources: [...project.sources, attachment] };
  assert.equal(listSources(snapshot).sources[1].attachedFile, true);
  const page = tableRows(snapshot, { sourceId: "att-1", limit: 2, offset: 2, columns: ["Place", "coord_n", "nope"] });
  assert.deepEqual(page.rows.map(row => [row.key, row.status, row.row]), [
    ["2", "unmapped", { Place: "Kuzguncuk", coord_n: "41,0369" }],
    ["3", "unmapped", { Place: "Belgrad Ormanı", coord_n: "" }],
  ]);
  assert.deepEqual([page.total, page.returned], [4, 2]);
});
