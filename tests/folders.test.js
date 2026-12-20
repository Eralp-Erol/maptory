import test from "node:test";
import assert from "node:assert/strict";
import {
  addFolder, checkWorkspace, duplicateSource, folderList, folderSources, listEntries, moveFolder, moveNode, moveSource,
  moveToFolder, parentOf, removeFolder, removeSource, renameFolder, setFolderCollapsed, sourceOrder, stackedLayers, workspace,
} from "../src/workspace.js";

import { readSource } from "../src/table-import.js";

const dataset = title => ({ ...readSource(title + ".geojson", JSON.stringify({ type: "FeatureCollection",
  features: [{ type: "Feature", geometry: { type: "Point", coordinates: [1, 0] }, properties: { name: title } }] })), title });
const names = project => sourceOrder(project).map(source => source.dataset.title);
const shapeOf = nodes => nodes.map(node => node.source ? node.source.dataset.title : [node.folder.title, shapeOf(node.children)]);
const shape = project => shapeOf(listEntries(project));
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
  assert.deepEqual(shape(addFolder(p, "Empty", []).project)[0], ["Empty", []], "an empty folder is allowed");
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

test("sources join and leave folders; an empty folder stays until it is removed", () => {
  const p = base();
  let { project, folder } = addFolder(p, "Transit", [id(p, "B")]);
  project = moveToFolder(project, id(p, "E"), folder.id);
  assert.deepEqual(shape(project), ["A", ["Transit", ["B", "E"]], "C", "D"]);
  project = moveToFolder(project, id(p, "B"), null);
  assert.deepEqual(shape(project), ["A", ["Transit", ["E"]], "B", "C", "D"]);
  project = moveToFolder(project, id(p, "E"), null);
  assert.deepEqual(shape(project), ["A", ["Transit", []], "E", "B", "C", "D"]);
  assert.equal(project.folders.length, 1);
  assert.throws(() => moveToFolder(project, id(p, "A"), "missing"));
});

test("an empty folder, subfolders, moving across the tree and refusing a folder inside itself", () => {
  const p = base();
  let { project, folder: europe } = addFolder(p, "Europe", []);
  assert.deepEqual(shape(project), [["Europe", []], "A", "B", "C", "D", "E"]);
  let germany;
  ({ project, folder: germany } = addFolder(project, "Germany", [], europe.id));
  project = moveNode(project, id(p, "C"), germany.id, 0);
  project = moveNode(project, id(p, "A"), europe.id, 5);
  assert.deepEqual(shape(project), [["Europe", [["Germany", ["C"]], "A"]], "B", "D", "E"]);
  // The map draws in the same order as the tree.
  assert.deepEqual(stackedLayers(project).map(entry => entry.source.dataset.title).reverse(), ["C", "A", "B", "D", "E"]);
  assert.equal(parentOf(project, id(p, "C")).title, "Germany");
  assert.equal(parentOf(project, germany.id).title, "Europe");
  assert.deepEqual(folderSources(project, europe.id).map(source => source.dataset.title), ["C", "A"]);
  assert.deepEqual(folderList(project).map(({ folder, level }) => [folder.title, level]), [["Europe", 0], ["Germany", 1]]);
  assert.throws(() => moveNode(project, europe.id, germany.id, 0), /inside itself/);
  assert.throws(() => moveNode(project, europe.id, europe.id, 0), /inside itself/);
  // A folder moves with everything in it; taking Germany out puts it just below Europe.
  project = moveToFolder(project, germany.id, null);
  assert.deepEqual(shape(project), [["Europe", ["A"]], ["Germany", ["C"]], "B", "D", "E"]);
  // Nesting stops at six levels.
  let deep = project, parent = null;
  for (let level = 0; level < 6; level++) ({ project: deep, folder: parent } = addFolder(deep, "L" + level, [], parent?.id ?? null));
  assert.throws(() => addFolder(deep, "L6", [], parent.id), /6 deep/);
  assert.throws(() => moveNode(deep, germany.id, parent.id, 0), /6 deep/);
});

test("duplicate keeps a copy with its own id just below the original, and copies can sit in other folders", () => {
  const p = base();
  let { project, folder } = addFolder(p, "Favourites", []);
  const { project: copied, source } = duplicateSource(project, id(p, "B"));
  assert.equal(source.dataset.title, "B (copy)");
  assert.notEqual(source.id, id(p, "B"));
  assert.deepEqual(shape(copied), [["Favourites", []], "A", "B", "B (copy)", "C", "D", "E"]);
  const filed = moveToFolder(copied, source.id, folder.id);
  assert.deepEqual(shape(filed), [["Favourites", ["B (copy)"]], "A", "B", "C", "D", "E"]);
  assert.deepEqual(shape(checkWorkspace(JSON.parse(JSON.stringify(filed)))), shape(filed));
  assert.throws(() => duplicateSource(p, "missing"));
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
  const fewer = removeSource(removeSource(project, id(p, "B")), id(p, "C"));
  assert.deepEqual(shape(fewer), ["A", ["Rail", []], "D", "E"], "removing its sources leaves the folder");
  assert.deepEqual(shape(checkWorkspace(JSON.parse(JSON.stringify(fewer)))), shape(fewer));
});

test("folders survive export and import, UI-05 files are converted, and broken trees are refused", () => {
  const p = base();
  const { project } = addFolder(p, "Transit", [id(p, "B"), id(p, "C")]);
  const reopened = checkWorkspace(JSON.parse(JSON.stringify(setFolderCollapsed(project, project.folders[0].id, true))));
  assert.deepEqual(shape(reopened), shape(project));
  assert.equal(reopened.folders[0].collapsed, true);
  const old = JSON.parse(JSON.stringify(p));
  assert.equal(old.folders, undefined);
  assert.deepEqual(shape(checkWorkspace(old)), ["A", "B", "C", "D", "E"]);
  // A UI-05 file: the folder is named on each source, and sits where its top source is drawn.
  const ui05 = JSON.parse(JSON.stringify(p));
  ui05.folders = [{ id: "f1", title: "Transit" }];
  ui05.sources.find(source => source.dataset.title === "B").folder = "f1";
  ui05.sources.find(source => source.dataset.title === "D").folder = "f1";
  const converted = checkWorkspace(ui05);
  assert.deepEqual(shape(converted), ["A", ["Transit", ["B", "D"]], "C", "E"]);
  assert.ok(converted.sources.every(source => !("folder" in source)));
  const stray = JSON.parse(JSON.stringify(p));
  stray.sources[0].folder = "f";
  assert.throws(() => checkWorkspace(stray), /Unknown folder/);
  assert.throws(() => checkWorkspace({ ...JSON.parse(JSON.stringify(project)), folders: [{ id: "f", title: "" }] }), /Invalid folder/);
  assert.throws(() => checkWorkspace({ ...JSON.parse(JSON.stringify(project)), tree: [{ folder: 1 }] }), /Invalid layer tree/);
  let deep = [{ source: id(p, "A") }];
  for (let level = 0; level < 8; level++) deep = [{ folder: project.folders[0].id, children: deep }];
  assert.throws(() => checkWorkspace({ ...JSON.parse(JSON.stringify(project)), tree: deep }), /Invalid layer tree/);
  // Unknown and repeated ids are dropped; what the tree leaves out goes on top.
  const messy = JSON.parse(JSON.stringify(project));
  messy.tree = [{ source: "gone" }, { source: id(p, "E") }, { source: id(p, "E") }];
  assert.deepEqual(shape(checkWorkspace(messy)), [["Transit", []], "A", "B", "C", "D", "E"]);
});
