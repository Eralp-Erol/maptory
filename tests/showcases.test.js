import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import catalog from "../src/catalog.json" with { type: "json" };
import { checkWorkspace, starterDatasets } from "../src/workspace.js";
import { newId } from "../src/id.js";

test("a fresh install opens every example once: countries, cities, subway, vegan places and ramen shops", async () => {
  const load = async path => ({ ok: true, json: async () => JSON.parse(await readFile(new URL("../public/" + path.slice(2), import.meta.url), "utf8")) });
  const titles = (await starterDatasets(catalog.examples, load)).map(dataset => dataset.title);
  assert.deepEqual(titles, ["World countries", "Major cities of the world", "New York City Subway", "Vegan places in Berlin", "Ramen shops in Tokyo"]);
  // One example that cannot be fetched is skipped; the rest still open.
  const failing = async path => path.includes("tokyo") ? { ok: false } : load(path);
  assert.equal((await starterDatasets(catalog.examples, failing)).length, 4);
});

test("ids are valid v4 UUIDs without crypto.randomUUID, as on a tablet over plain http", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis.crypto.constructor.prototype, "randomUUID");
  delete globalThis.crypto.constructor.prototype.randomUUID;
  try {
    assert.equal(typeof globalThis.crypto.randomUUID, "undefined");
    const ids = new Set(Array.from({ length: 200 }, newId));
    assert.equal(ids.size, 200);
    for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  } finally {
    Object.defineProperty(globalThis.crypto.constructor.prototype, "randomUUID", original);
  }
});

test("every bundled demo validates and carries its source, license and retrieval date", async () => {
  assert.equal(catalog.initial, undefined, "a fresh install opens the starter examples, not one fixed package");
  assert.equal(catalog.examples.length, 5);
  for (const { path } of catalog.examples) {
    const project = checkWorkspace(JSON.parse(await readFile(new URL("../public/" + path.slice(2), import.meta.url), "utf8")));
    for (const { dataset } of project.sources) {
      assert.match(dataset.source.url, /^https:\/\//, dataset.id);
      assert.ok(dataset.metadata.license && dataset.metadata.retrieved, dataset.id);
      assert.ok(dataset.data.features.length > 100, dataset.id);
    }
  }
});
