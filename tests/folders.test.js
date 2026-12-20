import test from "node:test";
import assert from "node:assert/strict";
import {
  addFolder, checkWorkspace, listEntries, moveFolder, moveSource, moveToFolder, removeFolder, removeSource,
  renameFolder, setFolderCollapsed, sourceOrder, stackedLayers, workspace,
} from "../src/workspace.js";

import { readSource } from "../src/table-import.js";

const dataset = title => ({ ...readSource(title + ".geojson", JSON.stringify({ type: "FeatureCollection",
  features: [{ type: "Feature", geometry: { type: "Point", coordinates: [1, 0] }, properties: { name: title } }] })), title });
const names = project => sourceOrder(project).map(source => source.dataset.title);
const shape = project => listEntries(project).map(entry => entry.source ? entry.source.dataset.title
  : [entry.folder.title, entry.sources.map(source => source.dataset.title)]);
// Five sources, A drawn on top.
const base = () => moveSource(workspace(["E", "D", "C", "B", "A"].map(dataset)), "x", 0);
const id = (project, title) => project.sources.find(source => source.dataset.title === title).id;

test("a folder takes the place of its highest source and keeps its sources together", () => {
  const p = base();
  assert.deepEqual(names(p), ["A", "B", "C", "D", "E"]);
  const { project, folder } = addFolder(p, "  Transit  ", [id(p, "B"), id(p, "D")]);
  assert.equal(folder.title, "Transit");
  assert.deepEqual(shape(project), ["A", ["Transit", ["B", "D"]], "C", "E"]);
  // The map draws in the same order as the list.
  assert.deepEqual(stackedLayers(project).map(entry => entry.source.dataset.title).reverse(), ["A", "B", "D", "C", "E"]);
  assert.throws(() => addFolder(p, " ", [id(p, "A")]));
  assert.throws(() => addFolder(p, "Empty", []));
});

test("folders move as one, and sources move inside their folder", () => {
  const p = base();
  const { project } = addFolder(p, "Transit", [id(p, "B"), id(p, "C")]);
  const folderId = project.folders[0].id;
  assert.deepEqual(shape(project), ["A", ["Transit", ["B", "C"]], "D", "E"]);
  const down = moveFolder(project, folderId, 2);
  assert.deepEqual(shape(down), ["A", "D", ["Transit", ["B", "C"]], "E"]);
  assert.deepEqual(shape(moveFolder(project, folderId, 0)), [["Transit", ["B", "C"]], "A", "D", "E"]);
  assert.equal(moveFolder(project, folderId, 1), project);
  // Inside a folder the index counts the folder's sources only.
  assert.deepEqual(shape(moveSource(project, id(p, "C"), 0)), ["A", ["Transit", ["C", "B"]], "D", "E"]);
  // A source outside jumps over the whole folder.
  assert.deepEqual(shape(moveSource(project, id(p, "D"), 1)), ["A", "D", ["Transit", ["B", "C"]], "E"]);
});

test("sources join and leave folders; an empty folder goes away", () => {
  const p = base();
  let { project, folder } = addFolder(p, "Transit", [id(p, "B")]);
  project = moveToFolder(project, id(p, "E"), folder.id);
  assert.deepEqual(shape(project), ["A", ["Transit", ["B", "E"]], "C", "D"]);
  project = moveToFolder(project, id(p, "B"), null);
  assert.deepEqual(shape(project), ["A", ["Transit", ["E"]], "B", "C", "D"]);
  project = moveToFolder(project, id(p, "E"), null);
  assert.deepEqual(shape(project), ["A", "E", "B", "C", "D"]);
  assert.equal(project.folders, undefined);
  assert.throws(() => moveToFolder(project, id(p, "A"), "missing"));
});

test("rename, collapse, ungroup and removing the last source", () => {
  const p = base();
  let { project, folder } = addFolder(p, "Transit", [id(p, "B"), id(p, "C")]);
  project = renameFolder(project, folder.id, "Rail");
  assert.equal(project.folders[0].title, "Rail");
  assert.equal(renameFolder(project, folder.id, "  "), project);
  project = setFolderCollapsed(project, folder.id, true);
  assert.equal(project.folders[0].collapsed, true);
  assert.equal("collapsed" in setFolderCollapsed(project, folder.id, false).folders[0], false);
  const ungrouped = removeFolder(project, folder.id);
  assert.deepEqual(shape(ungrouped), ["A", "B", "C", "D", "E"]);
  assert.equal(ungrouped.folders, undefined);
  assert.ok(ungrouped.sources.every(source => !("folder" in source)));
  const fewer = removeSource(removeSource(project, id(p, "B")), id(p, "C"));
  assert.equal(fewer.folders, undefined);
});

test("folders survive export and import, and old files open unchanged", () => {
  const p = base();
  const { project } = addFolder(p, "Transit", [id(p, "B"), id(p, "C")]);
  const reopened = checkWorkspace(JSON.parse(JSON.stringify(setFolderCollapsed(project, project.folders[0].id, true))));
  assert.deepEqual(shape(reopened), shape(project));
  assert.equal(reopened.folders[0].collapsed, true);
  const old = JSON.parse(JSON.stringify(p));
  assert.equal(old.folders, undefined);
  assert.deepEqual(shape(checkWorkspace(old)), ["A", "B", "C", "D", "E"]);
  const broken = structuredClone(JSON.parse(JSON.stringify(project)));
  broken.sources[0].folder = "missing";
  assert.throws(() => checkWorkspace(broken), /Unknown folder/);
  assert.throws(() => checkWorkspace({ ...JSON.parse(JSON.stringify(project)), folders: [{ id: "f", title: "" }] }), /Invalid folder/);
  const stray = JSON.parse(JSON.stringify(p));
  stray.sources[0].folder = "f";
  assert.throws(() => checkWorkspace(stray), /Unknown folder/);
});
