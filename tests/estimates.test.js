import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readSource, reviewTable } from "../src/table-import.js";
import { repairDataset, repairedCsv, withoutEstimates } from "../src/repair.js";
import { propose, workspace, checkWorkspace } from "../src/workspace.js";
import { select } from "../src/query.js";
import { createGeocoder, loggedCandidates, USER_AGENT } from "../tools/geocode.mjs";
import { unmappedRows } from "../tools/assistant-data.mjs";

const csv = "Place,District,lat,lon\nModa Sahil,Kadıköy,40.9812,29.0247\nBelgrad Ormanı,Sarıyer,,\n";
const belgrad = { candidate: "way/25453450", name: "Belgrad Ormanı", label: "Belgrad Ormanı, Sarıyer, İstanbul, Türkiye", kind: "boundary/protected_area",
  address: { city_district: "Sarıyer", province: "İstanbul", country: "Türkiye" }, lat: 41.1806, lon: 28.9805, query: "Belgrad Ormanı, Sarıyer, İstanbul" };
const nominatim = [{ osm_type: "way", osm_id: 25453450, name: "Belgrad Ormanı", display_name: belgrad.label, category: "boundary", type: "protected_area",
  address: { city_district: "Sarıyer", province: "İstanbul", country: "Türkiye", postcode: "34000" }, lat: "41.1806", lon: "28.9805" }];

test("estimates come only from returned candidates, get their own ring layer and can be removed", () => {
  const table = readSource("places.csv", csv);
  assert.throws(() => repairDataset(table, { estimates: [{ row: "1", candidate: "way/1", reason: "x" }], candidates: [belgrad] }), /not based on a candidate/);
  assert.throws(() => repairDataset(table, { estimates: [{ row: "0", candidate: belgrad.candidate, reason: "x" }], candidates: [belgrad] }), /already has a location/);
  const estimated = repairDataset(table, { estimates: [{ row: "1", candidate: belgrad.candidate, reason: "District and city match", lat: 1, lon: 2 }], candidates: [belgrad] });
  assert.equal(table.data.features.length, 1, "the input is untouched");
  assert.equal(estimated.records.rows["1"].lat, "", "the file's cells stay empty");
  const feature = estimated.data.features.find(item => item.id === "1");
  assert.deepEqual(feature.geometry.coordinates, [28.9805, 41.1806], "coordinates come from the candidate, not the action");
  assert.equal(feature.properties["maptory:location"], "estimated");
  assert.deepEqual(estimated.metadata.assistantEstimates[0], { row: "1", lat: 41.1806, lon: 28.9805, source: "OpenStreetMap Nominatim",
    candidate: "way/25453450", label: belgrad.label, query: belgrad.query, reason: "District and city match" });
  assert.deepEqual(estimated.layers.map(layer => [layer.id, layer.where, layer.style.marker]), [
    ["places", { field: "maptory:location", values: ["estimated"], not: true }, undefined],
    ["estimated", { field: "maptory:location", values: ["estimated"] }, "ring"],
  ]);
  const { collections } = select(estimated, new Set(["places", "estimated"]), new Map(), "");
  assert.deepEqual([collections.get("places").map(f => f.properties.key), collections.get("estimated").map(f => f.properties.key)], [["0"], ["1"]]);
  assert.deepEqual(reviewTable(estimated).counts, { mapped: 1, unmapped: 0, invalid: 0, estimated: 1 });

  const project = workspace([estimated]);
  checkWorkspace(project);
  const remapped = propose(project, project.revision, [], [{ source: project.sources[0].id, title: "District", lat: "lat", lon: "lon" }]);
  assert.equal(remapped.sources[0].dataset.data.length ?? remapped.sources[0].dataset.data.features.length, 2, "a new mapping keeps the estimate");
  const fixed = repairDataset(estimated, { edits: [{ row: "1", column: "lat", value: "41.18", reason: "r" }, { row: "1", column: "lon", value: "28.98", reason: "r" }] });
  assert.equal(fixed.metadata.assistantEstimates, undefined, "a real location replaces the estimate");
  assert.deepEqual(fixed.layers.map(layer => [layer.id, layer.where]), [["places", undefined]]);

  const removed = withoutEstimates(estimated);
  assert.deepEqual([removed.data.features.length, removed.layers.length, removed.metadata.assistantEstimates], [1, 1, undefined]);
  const lines = repairedCsv(estimated).trim().split("\r\n");
  assert.equal(lines[0], "Place,District,lat,lon,maptory_fixes,maptory_estimated_lat,maptory_estimated_lon,maptory_estimate_source");
  assert.equal(lines[2], 'Belgrad Ormanı,Sarıyer,,,,41.1806,28.9805,"OpenStreetMap Nominatim way/25453450: Belgrad Ormanı, Sarıyer, İstanbul, Türkiye"');
  assert.match(unmappedRows(workspace([estimated]), { sourceId: "places" }).rows[0].reason, /estimated location from OpenStreetMap/);
});

test("the geocoder identifies itself, spaces and caps lookups, caches answers and logs candidates", async () => {
  const dir = mkdtempSync(join(tmpdir(), "maptory-geocode-test-"));
  const calls = [], waits = [];
  const fetch = async (url, options) => {
    calls.push({ url: new URL(url), agent: options.headers["User-Agent"] });
    return { ok: true, json: async () => nominatim };
  };
  try {
    const geocode = createGeocoder({ dir, url: "http://geo.test/search", fetch, max: 2, sleep: async ms => waits.push(ms) });
    const first = await geocode({ query: belgrad.query, countryCodes: "TR" });
    assert.deepEqual(first.candidates, [belgrad]);
    assert.equal(calls[0].agent, USER_AGENT);
    assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), { q: belgrad.query, format: "jsonv2", addressdetails: "1", limit: "5", "accept-language": "en", countrycodes: "tr" });
    await geocode({ query: "belgrad ormanı, sarıyer, istanbul", countryCodes: "tr" });
    assert.equal(calls.length, 1, "the same query is answered from the cache");
    await geocode({ query: "Moda Sahil, Kadıköy" });
    assert.equal(calls.length, 2);
    assert.ok(waits.length === 1 && waits[0] > 1000, "the second request waits about a second");
    await assert.rejects(geocode({ query: "Anıtkabir" }), /Lookup limit reached/);
    await assert.rejects(geocode({ query: "" }), /1-200 characters/);
    assert.deepEqual(loggedCandidates(dir).map(item => item.candidate), ["way/25453450"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the MCP server's geocode tool reaches the configured geocoder and logs for the bridge", async () => {
  const dir = mkdtempSync(join(tmpdir(), "maptory-geocode-mcp-"));
  const snapshot = join(dir, "snapshot.json");
  const project = workspace([readSource("places.csv", "Name,District,City,lat,lon\nBelgrad Ormanı,Sarıyer,İstanbul,,\nnowhere,,,,\n")]);
  const sourceId = project.sources[0].id;
  const [belgradRow, nowhereRow] = unmappedRows(project, { sourceId }).rows.map(row => row.key);
  writeFileSync(snapshot, JSON.stringify(project));
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(new URL(req.url, "http://x").searchParams.get("q") === "nowhere" ? [] : nominatim));
  });
  await new Promise(ok => server.listen(0, "127.0.0.1", ok));
  const child = spawn(process.execPath, [fileURLToPath(new URL("../tools/maptory-data-mcp.mjs", import.meta.url)), snapshot],
    { env: { ...process.env, MAPTORY_GEOCODER_URL: `http://127.0.0.1:${server.address().port}/search` } });
  const replies = new Map();
  let buffer = "", next = 1;
  child.stdout.on("data", chunk => {
    buffer += chunk;
    for (let i; (i = buffer.indexOf("\n")) >= 0; buffer = buffer.slice(i + 1)) {
      const message = JSON.parse(buffer.slice(0, i));
      replies.get(message.id)?.(message);
    }
  });
  const call = (method, params) => new Promise(ok => {
    const id = next++;
    replies.set(id, ok);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
  try {
    const list = await call("tools/list", {});
    assert.ok(list.result.tools.some(tool => tool.name === "geocode"));
    const found = await call("tools/call", { name: "geocode", arguments: { sourceId, row: belgradRow, query: belgrad.query } });
    assert.deepEqual(JSON.parse(found.result.content[0].text).candidates, [belgrad]);
    const none = await call("tools/call", { name: "geocode", arguments: { sourceId, row: nowhereRow, query: "nowhere" } });
    assert.deepEqual(JSON.parse(none.result.content[0].text).candidates, []);
    const leak = await call("tools/call", { name: "geocode", arguments: { sourceId, row: nowhereRow, query: "Belgrad Ormanı" } });
    assert.ok(leak.result.isError && /own cells/.test(leak.result.content[0].text), "words from another row are refused before any request");
    assert.deepEqual(loggedCandidates(dir).map(item => item.candidate), ["way/25453450"]);
  } finally {
    child.kill();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
