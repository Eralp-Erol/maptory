import test from "node:test";
import assert from "node:assert/strict";
import { webTable, webTableDataset } from "../src/web-table.js";
import { reviewTable } from "../src/table-import.js";

const doner = {
  title: "The 100 best döner places", page: "https://worthajourney.com/kebab-doner/", license: "",
  columns: ["rank", "name", "city", "country", "Latitude"],
  rows: [["1", "Kebabi", "Karlsruhe", "Germany", "49.01"], ["2", " Mustafa's  Gemüse Kebap ", "Berlin", "Germany", "52.4"], ["3", "short"], ["", "", "", "", ""]],
};

test("a list copied from a page becomes a table without locations, with the page as its source", () => {
  const table = webTable(doner);
  assert.deepEqual(table.columns, ["rank", "name", "city", "country"], "coordinates from the model are dropped");
  assert.equal(table.dropped, 1);
  assert.deepEqual(table.rows, [["1", "Kebabi", "Karlsruhe", "Germany"], ["2", "Mustafa's Gemüse Kebap", "Berlin", "Germany"]]);
  assert.equal(table.license, "not stated");
  const dataset = webTableDataset(table, "2026-12-20");
  assert.equal(dataset.data.features.length, 0, "no row is placed before OpenStreetMap is asked");
  assert.equal(reviewTable(dataset).counts.mapped, 0);
  assert.equal(Object.keys(dataset.records.rows).length, 2);
  assert.deepEqual(dataset.source, { title: "Copied from the page · not stated", url: "https://worthajourney.com/kebab-doner/" });
  assert.deepEqual(dataset.metadata.origin, { page: "https://worthajourney.com/kebab-doner/", license: "not stated", copiedByAssistant: true, copied: "2026-12-20" });
});

test("unusable tables are refused", () => {
  assert.equal(webTable(null), null);
  assert.equal(webTable({ ...doner, page: "javascript:alert(1)" }), null);
  assert.equal(webTable({ ...doner, columns: ["name", "Name"] }), null, "duplicate columns");
  assert.equal(webTable({ ...doner, columns: ["lat", "lon"], rows: [["1", "2"]] }), null, "only coordinates");
  assert.equal(webTable({ ...doner, rows: [] }), null);
  assert.equal(webTable({ ...doner, columns: Array.from({ length: 13 }, (_, i) => "c" + i) }), null);
  const long = webTable({ ...doner, columns: ["name"], rows: Array.from({ length: 600 }, (_, i) => ["x".repeat(400) + i]) });
  assert.equal(long.rows.length, 500);
  assert.equal(long.rows[0][0].length, 300);
});
