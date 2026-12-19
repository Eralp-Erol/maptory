import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import catalog from "../src/catalog.json" with { type: "json" };
import { checkWorkspace } from "../src/workspace.js";

test("every bundled demo validates and carries its source, license and retrieval date", async () => {
  assert.equal(catalog.initial, undefined, "a fresh install must start empty");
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
