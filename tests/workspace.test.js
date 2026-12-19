import test from "node:test";
import assert from "node:assert/strict";
import {
  workspace,
  inventory,
  propose,
  checkWorkspace,
} from "../src/workspace.js";
import { readSource, combineSavedLists } from "../src/table-import.js";

test("saved-list CSV preserves shared memberships, quoted notes and unmapped rows", () => {
  const header = "Title,Note,URL,Tags,Comment\r\n";
  const pin =
    'Pin,"a, b\nsecond line","https://www.google.com/maps/search/45,27?data=!1s0x12:0x34",,\r\n';
  const [data] = combineSavedLists([
    readSource(
      "A.csv",
      header +
        pin +
        "Place,,https://www.google.com/maps/place/X/data=!1s0xa:0xb,,",
    ),
    readSource("B.csv", header + pin),
  ]);
  assert.equal(Object.keys(data.records.rows).length, 2);
  assert.deepEqual(data.data.features[0].properties.lists, ["A", "B"]);
  assert.deepEqual(data.data.features[0].geometry.coordinates, [27, 45]);
});
test("proposal maps unfamiliar fields, groups and hides layers atomically; export reopens", () => {
  const p = workspace([
    readSource(
      "survey.json",
      '{"facilities":[{"facility":"Park","north":49,"east":12}]}',
    ),
  ]);
  const [l] = inventory(p);
  const next = propose(
    p,
    0,
    [{ ...l, group: "Visits", visible: false }],
    [{ source: p.sources[0].id, title: "facility", lat: "north", lon: "east" }],
  );
  assert.equal(p.sources[0].dataset.data.features.length, 0);
  assert.deepEqual(
    next.sources[0].dataset.data.features[0].geometry.coordinates,
    [12, 49],
  );
  assert.deepEqual(
    inventory(checkWorkspace(JSON.parse(JSON.stringify(next)))),
    [{ ...l, group: "Visits", visible: false }],
  );
  assert.throws(() => propose(next, 0, [l]), /project changed/);
  assert.throws(() => propose(p, 0, [{ ...l, key: "unknown" }]));
});

test("version 1 proposals stage exact selectors, preserves unrelated layers and rejects invalid commands", async () => {
  const { reviewProposal } = await import("../src/proposals.js");
  const p = workspace([
    readSource("Food.csv", "name,lat,lon\nCafe,40,28"),
    readSource("Visits.csv", "name,lat,lon\nPark,40,28"),
  ]);
  const packet = { version: 1, id: "demo", summary: "Group and hide Food", commands: [
    {selector: {name: "Food"}, group: "Weekend"},
    {selector: {group: "Weekend"}, visible: false},
  ] };
  const next = reviewProposal(p, packet).project;
  assert.deepEqual(inventory(next).map(({name, group, visible}) => ({name, group, visible})), [
    {name: "Food", group: "Weekend", visible: false},
    {name: "Visits", group: "", visible: true},
  ]);
  assert.equal(p.revision, 0);
  assert.equal(inventory(p)[0].group, "");
  assert.throws(() => reviewProposal(p, {...packet, commands: [{selector:{name:"Missing"}, visible:false}]}));
  assert.throws(() => reviewProposal(p, {...packet, commands: [{selector:{}, visible:false}]}));
  assert.throws(() => reviewProposal(p, {...packet, commands: [{selector:{all:true}, code:"anything"}]}));
  assert.throws(() => reviewProposal(p, {...packet, commands: [{selector:{all:true, name:"Food"}, visible:false}]}));
});

test("removing sources is immutable, cleans unused groups and allows empty workspaces", async () => {
  const {removeSource}=await import("../src/workspace.js");
  const p=workspace([readSource("A.csv","name,lat,lon\nCafe,40,28"),readSource("B.csv","name,lat,lon\nPark,40,28")]);
  const grouped=propose(p,p.revision,[{...inventory(p)[0],group:"A only"}]);
  const next=removeSource(grouped,grouped.sources[0].id);
  assert.equal(grouped.sources.length,2);
  assert.equal(next.sources.length,1);
  assert.deepEqual(next.groups,[]);
  assert.equal(next.sources[0].id,grouped.sources[1].id);
  const empty=removeSource(next,next.sources[0].id);
  assert.deepEqual(checkWorkspace(JSON.parse(JSON.stringify(empty))).sources,[]);
  assert.throws(()=>removeSource(empty,"unknown"));
});

test("explicit draw order is validated, retained on add and pruned on removal", async () => {
  const { moveLayer, removeSource, stackedLayers } = await import("../src/workspace.js");
  const csv = (name) => readSource(name + ".csv", "name,lat,lon\nMarker,40,28");
  const original = workspace([csv("First"), csv("Second")]);
  const key = stackedLayers(original)[0].key;
  const ordered = moveLayer(original, key, 1);
  ordered.sources.push(...workspace([csv("Third")]).sources);
  assert.deepEqual(stackedLayers(checkWorkspace(ordered)).map(entry => entry.source.dataset.title), [
    "Second", "First", "Third",
  ]);
  const remaining = removeSource(ordered, original.sources[0].id);
  assert.equal(remaining.layerOrder.length, 1);
  assert.throws(() => checkWorkspace({ ...remaining, layerOrder: [key] }), /Invalid layer order/);
  assert.throws(() => checkWorkspace({ ...remaining, layerOrder: [...remaining.layerOrder, ...remaining.layerOrder] }), /Invalid layer order/);
  assert.throws(() => checkWorkspace({ ...remaining, sources: [{ ...remaining.sources[0], visible: "no" }] }), /Invalid source visibility/);
});

test("repeat saved-list merges are idempotent and only join validated place references", async () => {
  const { addSources } = await import("../src/workspace.js");
  const header = "Title,Note,URL,lat,lon\n";
  const v1 = readSource("Day.csv", header + [
    "Pin,first,https://www.google.com/maps/place/Pin/data=!1s0x1:0xAB,40,28",
    "Nearby,no stable id,https://www.google.com/maps/place/Nearby,40,28",
    "Nearby,other record,https://www.google.com/maps/place/Nearby,40,28",
    "Spoof,external,https://example.test/maps/place/Pin/data=!1s0x1:0xAB,40,28",
  ].join("\n"));
  const v2 = readSource("Day.csv", header + [
    "Pin,second,https://www.google.com/maps?ftid=0x01:0xab,41,28",
    "New,unknown,https://www.google.com/maps/place/New/data=!1s0x2:0xb,,",
  ].join("\n"));
  const original = addSources(workspace([]), [v1]);
  const id = original.sources[0].id;
  const merged = addSources(original, [v2], ["merge", id]);
  const dataset = merged.sources[0].dataset;
  assert.equal(merged.sources[0].id, id);
  assert.equal(dataset.layers.length, 1);
  assert.equal(dataset.data.features.length, 3);
  assert.equal(Object.keys(dataset.records.rows).length, 5);
  assert.equal(dataset.records.rows["feature:1:ab"].coordinateStatus, "conflicts");
  assert.deepEqual(dataset.records.rows["feature:1:ab"].entries.map(entry => entry.row.Note), ["first", "second"]);
  assert.equal(dataset.records.rows["feature:2:b"].coordinateStatus, "unknown");
  const roundTrip = checkWorkspace(JSON.parse(JSON.stringify(merged)));
  const repeated = addSources(roundTrip, [v2], ["merge", id]);
  assert.deepEqual(repeated.sources[0].dataset, roundTrip.sources[0].dataset);
  const replaced = addSources(repeated, [v2], ["replace", id]);
  assert.equal(replaced.sources[0].dataset.layers[0].id, dataset.layers[0].id);
  assert.deepEqual(replaced.sources[0].dataset.records.rows["feature:1:ab"].entries.map(entry => entry.row.Note), ["second"]);
  assert.equal(addSources(original, [v1]).sources.length, 2);
});

test("merges unambiguous legacy lists and retains their prior coordinates", async () => {
  const { addSources } = await import("../src/workspace.js");
  const legacy = workspace([combineSavedLists([
    readSource("Legacy.csv", 'Title,Note,URL\nPlace,old,"https://www.google.com/maps/search/45,27?data=!1s0x1:0x2"'),
  ])[0]]);
  const dataset = legacy.sources[0].dataset;
  delete dataset.metadata;
  for (const properties of [
    ...Object.values(dataset.records.rows),
    ...dataset.data.features.map(feature => feature.properties),
  ]) {
    properties.entries = properties.entries.map(entry => entry.row ? { list: entry.list, ...entry.row } : entry);
  }
  const added = readSource("Later.csv", "Title,Note,URL\nPlace,new,https://www.google.com/maps?ftid=0x1:0x2");
  const merged = addSources(legacy, [added], ["merge", legacy.sources[0].id]).sources[0].dataset;
  assert.deepEqual(merged.data.features[0].geometry.coordinates, [27, 45]);
  assert.deepEqual(merged.records.rows["feature:1:2"].lists, ["Legacy", "Later"]);
  assert.deepEqual(merged.records.rows["feature:1:2"].entries.map(entry => entry.row.Note), ["old", "new"]);
});

test("version 2 proposals pin the draft revision, use stable layer IDs and report the exact diff", async () => {
  const { proposalContext, reviewProposal } = await import("../src/proposals.js");
  const p = workspace([readSource("Visits.csv", "name,lat,lon\nPrivate park,40,28")]);
  const context = proposalContext(p);
  assert.equal(context.baseRevision, 0);
  assert.ok(!JSON.stringify(context).includes("Private park"));
  const { sourceId, layerId } = context.layers[0];
  const edit = { selector: { sourceId, layerId }, visible: false, style: { color: "#123456", opacity: 0.5 } };
  const packet = { version: 2, id: "local-1", summary: "Change Visits", baseRevision: 0, commands: [edit] };
  const reviewed = reviewProposal(p, packet);
  assert.deepEqual(reviewed.changes[0], {
    source: "Visits", layer: "Visits", fields: [
      { field: "visible", before: true, after: false },
      { field: "color", before: "#287a71", after: "#123456" },
      { field: "opacity", before: undefined, after: 0.5 },
    ],
  });
  assert.equal(reviewed.project.sources[0].dataset.layers[0].visible, false);
  assert.equal(p.sources[0].dataset.layers[0].style.color, "#287a71");
  assert.throws(() => reviewProposal(reviewed.project, packet), /workspace version does not match/);
  assert.throws(() => reviewProposal(p, {
    ...packet, commands: [{ ...edit, style: { url: "https://example.test/" } }],
  }));
  assert.throws(() => reviewProposal(p, {
    ...packet, commands: [edit, { selector: { sourceId, layerId: "unknown" }, visible: false }],
  }));
  assert.equal(p.revision, 0);
});

test("new sources with a stock colour take the next data palette colour", async () => {
  const { addSources } = await import("../src/workspace.js");
  const { DATA_PALETTE } = await import("../src/palette.js");
  const table = name => readSource(name + ".csv", "name,lat,lon\nA,40,28\n");
  const one = addSources(workspace([]), [table("a")]);
  const custom = table("c");
  custom.layers[0].style.color = "#ff0000";
  const two = addSources(one, [table("b"), custom]);
  assert.deepEqual(two.sources.map(s => s.dataset.layers[0].style.color), [DATA_PALETTE[0], DATA_PALETTE[1], "#ff0000"]);
});

test("the source list follows the drawing order, and moving a source redraws the map in the new order", async () => {
  const { moveSource, sourceOrder, stackedLayers } = await import("../src/workspace.js");
  const csv = (name) => readSource(name + ".csv", "name,lat,lon\nMarker,40,28");
  const project = workspace([csv("First"), csv("Second"), csv("Third")]);
  const titles = list => list.map(source => source.dataset.title);
  // Without a hand-made order, a later source is drawn on top and listed first.
  assert.deepEqual(titles(sourceOrder(project)), ["Third", "Second", "First"]);
  const moved = moveSource(project, project.sources[0].id, 0);
  assert.deepEqual(titles(sourceOrder(moved)), ["First", "Third", "Second"]);
  // The map draws bottom to top: the source at the top of the list is drawn last.
  assert.deepEqual(stackedLayers(moved).map(entry => entry.source.dataset.title), ["Second", "Third", "First"]);
  assert.equal(moved.revision, project.revision + 1);
  assert.equal(checkWorkspace(moved).sources.length, 3);
  // Moving to the same place, or an unknown source, changes nothing.
  assert.equal(moveSource(moved, moved.sources.at(-1).id, 0), moved);
  assert.equal(moveSource(moved, "unknown", 1), moved);
  // An index past either end clamps to it.
  assert.deepEqual(titles(sourceOrder(moveSource(moved, sourceOrder(moved)[0].id, 99))), ["Third", "Second", "First"]);
});

test("renaming a source trims and clamps the name and keeps its records", async () => {
  const { renameSource } = await import("../src/workspace.js");
  const project = workspace([readSource("Places.csv", "name,lat,lon\nMarker,40,28")]);
  const id = project.sources[0].id;
  const renamed = renameSource(project, id, "  My   places  ");
  assert.equal(renamed.sources[0].dataset.title, "My places");
  assert.equal(renamed.sources[0].dataset.data.features.length, 1);
  assert.equal(renameSource(project, id, "   "), project, "an empty name keeps the old one");
  assert.equal(renameSource(project, id, project.sources[0].dataset.title), project);
  assert.ok(renameSource(project, id, "x".repeat(500)).sources[0].dataset.title.length <= 200);
  assert.equal(checkWorkspace(renamed).sources[0].dataset.title, "My places");
});

test("new sources take palette colours the map does not use yet; packages keep their own", async () => {
  const { addSources } = await import("../src/workspace.js");
  const csv = (name) => readSource(name + ".csv", "name,lat,lon\nMarker,40,28");
  let project = workspace([]);
  for (const name of ["A", "B", "C"]) project = addSources(project, [csv(name)]);
  const colours = project.sources.map(source => source.dataset.layers[0].style.color);
  assert.equal(new Set(colours).size, 3);
  const pack = { ...csv("Pack"), id: "pack" };
  pack.layers = pack.layers.map(layer => ({ ...layer, style: { ...layer.style, color: "#123456" } }));
  const withPack = addSources(project, [pack]);
  assert.equal(withPack.sources.at(-1).dataset.layers[0].style.color, "#123456");
});
