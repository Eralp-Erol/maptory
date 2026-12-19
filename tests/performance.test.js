import test from "node:test";
import assert from "node:assert/strict";
import { readSource, reviewTable } from "../src/table-import.js";
import { repairDataset } from "../src/repair.js";
import { columnProfile } from "../src/column-rules.js";
import { select } from "../src/query.js";
import { workspace } from "../src/workspace.js";

// AS-09 budgets for the table pipeline (ms), with wide headroom over measured numbers (50k rows: parse ~50 ms, rules ~80 ms on an Apple Silicon laptop).
const BUDGET = { 10000: { parse: 500, rules: 800, profile: 400, query: 400 }, 50000: { parse: 2000, rules: 3000, profile: 1500, query: 1500 } };
const SNAPSHOT_LIMIT = 64 * 1024 * 1024;

for (const rows of [10000, 50000]) {
  test(`a ${rows}-row table with decimal commas is parsed, profiled, repaired by rules and queried within budget`, () => {
    const lines = ["name,category,latitude,longitude"];
    for (let i = 0; i < rows; i++) lines.push(`Place ${i},${["cafe", "park", "museum"][i % 3]},"${36 + (i % 6000) / 1000}".x,"${26 + (i % 1800) / 100}".x`.replaceAll(".x", "").replace(/"(\d+)\.(\d+)"/g, '"$1,$2"'));
    const time = run => { const start = performance.now(); const value = run(); return [value, performance.now() - start]; };
    const [dataset, parse] = time(() => readSource("t.csv", lines.join("\n")));
    const [, profile] = time(() => columnProfile(dataset.records.rows, ["latitude", "longitude"]));
    const [fixed, rules] = time(() => repairDataset(dataset, { rules: [{ rule: "decimal-comma", column: "latitude" }, { rule: "decimal-comma", column: "longitude" }] }));
    const [found, query] = time(() => select(fixed, new Set(["places"]), new Map(), "cafe"));
    assert.equal(fixed.data.features.length, rows);
    assert.equal(reviewTable(fixed).counts.mapped, rows);
    assert.equal(found.collections.get("places").length, Math.ceil(rows / 3));
    const measured = { parse, rules, profile, query };
    for (const [step, ms] of Object.entries(measured)) assert.ok(ms < BUDGET[rows][step], `${step} took ${Math.round(ms)} ms (budget ${BUDGET[rows][step]})`);
    assert.ok(JSON.stringify(workspace([fixed])).length < SNAPSHOT_LIMIT, "the assistant snapshot stays under 64 MB");
  });
}
