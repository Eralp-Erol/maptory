import { tableDataset } from "./table-import.js";
import { validate, validateLayer } from "./dataset.js";
import { combineSavedLists, isSavedCollection, isSavedTable } from "./saved-lists.js";
import { withEstimates } from "./repair.js";
import { paletteColor } from "./palette.js";
import { newId } from "./id.js";

export function workspace(datasets) {
  return {
    format: "maptory-workspace",
    version: 1,
    sources: datasets.map((dataset) => ({
      id: newId(),
      dataset: validate(dataset),
    })),
    groups: [],
    revision: 0,
  };
}

export function checkWorkspace(project) {
  if (
    project?.format !== "maptory-workspace" ||
    project.version !== 1 ||
    !Array.isArray(project.sources) ||
    !Array.isArray(project.groups) ||
    !Number.isSafeInteger(project.revision)
  )
    throw Error("Invalid workspace.");
  // The workspace name is optional; files without one open unchanged.
  if (project.title !== undefined && (typeof project.title !== "string" || !project.title.trim() || project.title.length > 120))
    throw Error("Invalid workspace title.");
  const ids = new Set();
  for (const id of project.groups) {
    if (typeof id !== "string" || !id.trim() || ids.has(id))
      throw Error("Invalid group.");
    ids.add(id);
  }
  const sources = new Set();
  for (const source of project.sources) {
    if (!source.id || typeof source.id !== "string" || sources.has(source.id))
      throw Error("Invalid source.");
    if (source.visible !== undefined && typeof source.visible !== "boolean")
      throw Error("Invalid source visibility.");
    if (source.showEstimates !== undefined && typeof source.showEstimates !== "boolean")
      throw Error("Invalid estimate visibility.");
    sources.add(source.id);
    source.dataset = validate(source.dataset);
    for (const layer of source.dataset.layers)
      if (layer.group && !ids.has(layer.group)) throw Error("Unknown group.");
  }
  // Folders are optional too ({ id, title, collapsed? }). The Layers list is a tree (project.tree) of
  // { source: id } and { folder: id, children } nodes; UI-05 files named the folder on each source instead.
  const folderIds = new Set();
  if (project.folders !== undefined) {
    if (!Array.isArray(project.folders)) throw Error("Invalid folders.");
    for (const folder of project.folders) {
      if (typeof folder?.id !== "string" || !folder.id || folderIds.has(folder.id) ||
          typeof folder.title !== "string" || !folder.title.trim() || folder.title.length > TITLE_LIMIT ||
          (folder.collapsed !== undefined && typeof folder.collapsed !== "boolean"))
        throw Error("Invalid folder.");
      folderIds.add(folder.id);
    }
  }
  for (const source of project.sources)
    if (source.folder !== undefined && (typeof source.folder !== "string" || !folderIds.has(source.folder))) throw Error("Unknown folder.");
  if (project.tree !== undefined) {
    const walk = (nodes, depth) => {
      if (!Array.isArray(nodes) || depth > MAX_DEPTH) throw Error("Invalid layer tree.");
      for (const node of nodes) {
        if (typeof node?.source === "string" && node.folder === undefined) continue;
        if (typeof node?.folder !== "string" || node.source !== undefined) throw Error("Invalid layer tree.");
        walk(node.children, depth + 1);
      }
    };
    walk(project.tree, 0);
  } else if (project.folders?.length) project.tree = legacyTree(project);
  for (const source of project.sources) delete source.folder;
  if (!project.folders?.length) delete project.folders;
  if (project.layerOrder !== undefined) {
    const keys = new Set(layerEntries(project).map(entry => entry.key));
    if (!Array.isArray(project.layerOrder) || !project.layerOrder.every(key => keys.delete(key)))
      throw Error("Invalid layer order.");
  }
  // Unknown or repeated ids in the tree are dropped; sources and folders it leaves out go on top.
  if (project.tree !== undefined) project.tree = rawTree(treeOf(project));
  return project;
}

export const TITLE_LIMIT = 120;
// The name shown for the map: its own title, else the only source's title. (The file format still calls the
// whole thing a workspace; the interface calls it a map.)
export function workspaceTitle(project) {
  if (project.title) return project.title;
  if (project.sources.length === 1) return project.sources[0].dataset.title;
  return project.sources.length ? "Untitled map" : "Empty map";
}
export function retitle(project, title) {
  const next = { ...project, revision: project.revision + 1 };
  const clean = String(title ?? "").replace(/\s+/g, " ").trim().slice(0, TITLE_LIMIT);
  if (clean) next.title = clean;
  else delete next.title;
  return next;
}

export const layerKey = (source, layer) =>
  JSON.stringify([source.id, layer.id]);
const geometryOrder = { Polygon: 0, LineString: 1, Point: 2 };

function layerEntries(project) {
  return project.sources.flatMap(source =>
    source.dataset.layers.map(layer => ({ source, layer, key: layerKey(source, layer) })),
  );
}

// Composed maps start with areas behind lines and points. Stable ties follow package order.
export function stackedLayers(project) {
  const entries = layerEntries(project);
  if (project.sources.length > 1)
    entries.sort((a, b) => geometryOrder[a.layer.geometry] - geometryOrder[b.layer.geometry]);
  const position = new Map((project.layerOrder ?? []).map((key, index) => [key, index]));
  return entries.sort((a, b) => (position.get(a.key) ?? entries.length) - (position.get(b.key) ?? entries.length));
}

// The sources as the Layers list shows them: the one drawn on top first. A source sits where its top layer is
// drawn, so the list matches the map even before anything was reordered by hand.
export function sourceOrder(project) {
  const top = new Map();
  stackedLayers(project).forEach((entry, index) => top.set(entry.source.id, index));
  return [...project.sources].sort((a, b) => (top.get(b.id) ?? -1) - (top.get(a.id) ?? -1));
}

// The Layers list as a tree, the one drawn on top first: { id, source } or { id, folder, children } nodes.
// Without project.tree (no folder was ever made) it follows the drawing order. Sources and folders the tree does
// not name (just added) sit on top, where a new source is drawn.
export const MAX_DEPTH = 6;
export function treeOf(project) {
  const sources = new Map(project.sources.map(source => [source.id, source]));
  const folders = new Map((project.folders ?? []).map(folder => [folder.id, folder]));
  const placed = new Set();
  const build = nodes => (nodes ?? []).flatMap(node => {
    const id = node.folder ?? node.source;
    if (placed.has(id)) return [];
    if (node.folder !== undefined) {
      const folder = folders.get(id);
      if (!folder) return build(node.children);
      placed.add(id);
      return [{ id, folder, children: build(node.children) }];
    }
    const source = sources.get(id);
    if (!source) return [];
    placed.add(id);
    return [{ id, source }];
  });
  const tree = build(project.tree);
  const looseFolders = [...folders.values()].filter(folder => !placed.has(folder.id)).map(folder => ({ id: folder.id, folder, children: [] }));
  const looseSources = sourceOrder(project).filter(source => !placed.has(source.id)).map(source => ({ id: source.id, source }));
  return [...looseFolders, ...looseSources, ...tree];
}
export const listEntries = treeOf;
export const flatSources = nodes => nodes.flatMap(node => node.source ? [node.source] : flatSources(node.children));
const rawTree = nodes => nodes.map(node => node.source ? { source: node.id } : { folder: node.id, children: rawTree(node.children) });
const cloneTree = nodes => nodes.map(node => node.children ? { ...node, children: cloneTree(node.children) } : { ...node });
function locate(nodes, id, parent = null) {
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    if (node.id === id) return { list: nodes, index, node, parent };
    const inside = node.children && locate(node.children, id, node);
    if (inside) return inside;
  }
  return null;
}
// How many folder levels a node takes up: 0 for a source, 1 for a folder plus its deepest subfolder.
const folderHeight = node => node.children ? 1 + Math.max(0, ...node.children.map(folderHeight)) : 0;
function folderLevel(tree, folderId) {
  let level = 0, hit = locate(tree, folderId);
  while (hit?.parent) { level++; hit = locate(tree, hit.parent.id); }
  return level;
}
// UI-05 files: each source named its folder, and a folder sat where its top source was drawn.
function legacyTree(project) {
  const tree = [], byFolder = new Map();
  for (const source of sourceOrder(project)) {
    if (!source.folder) { tree.push({ source: source.id }); continue; }
    let node = byFolder.get(source.folder);
    if (!node) byFolder.set(source.folder, node = { folder: source.folder, children: [] }), tree.push(node);
    node.children.push({ source: source.id });
  }
  return tree;
}

// Draws the sources in this order, top first. Each source's layers keep their order among themselves.
function drawInOrder(project, list) {
  const stack = stackedLayers(project);
  const sources = [...list].reverse();
  const layerOrder = sources.flatMap(source => stack.filter(entry => entry.source.id === source.id).map(entry => entry.key));
  return { ...project, sources, layerOrder, revision: project.revision + 1 };
}
function setTree(project, tree) {
  return drawInOrder({ ...project, tree: rawTree(tree) }, flatSources(tree));
}

// The folder a source or folder is in, or null.
export function parentOf(project, id) {
  return locate(treeOf(project), id)?.parent?.folder ?? null;
}
// Every source inside a folder, its subfolders included.
export function folderSources(project, folderId) {
  const hit = locate(treeOf(project), folderId);
  return hit?.node.children ? flatSources(hit.node.children) : [];
}
// The folders as a flat list in tree order, with their level, for menus.
export function folderList(project) {
  const out = [];
  const walk = (nodes, level) => nodes.forEach(node => {
    if (!node.folder) return;
    out.push({ folder: node.folder, level });
    walk(node.children, level + 1);
  });
  walk(treeOf(project), 0);
  return out;
}

// Moves a source or folder into a folder (null: the top level) at an index of that folder's list, counted without
// the moved item. Higher in the list is drawn on top. A folder cannot go inside itself or nest deeper than allowed.
export function moveNode(project, id, parentId = null, index = 0) {
  const tree = cloneTree(treeOf(project));
  const from = locate(tree, id);
  if (!from) throw Error("Unknown item.");
  const target = parentId ? locate(tree, parentId) : null;
  if (parentId && !target?.node.children) throw Error("Invalid folder.");
  if (parentId && (parentId === id || (from.node.children && locate(from.node.children, parentId))))
    throw Error("A folder cannot go inside itself.");
  if ((parentId ? folderLevel(tree, parentId) + 1 : 0) + folderHeight(from.node) > MAX_DEPTH) throw Error(`Folders nest at most ${MAX_DEPTH} deep.`);
  const list = target ? target.node.children : tree;
  from.list.splice(from.index, 1);
  const at = Math.max(0, Math.min(index, list.length));
  if (list === from.list && at === from.index) return project;
  list.splice(at, 0, from.node);
  return setTree(project, tree);
}
// Moves a source or folder to a place among its siblings.
export function moveSource(project, id, index) {
  const hit = locate(treeOf(project), id);
  return hit ? moveNode(project, id, hit.parent?.id ?? null, index) : project;
}
export const moveFolder = moveSource;

const cleanTitle = title => String(title ?? "").replace(/\s+/g, " ").trim().slice(0, TITLE_LIMIT);
// A new folder. With sources, it takes the place of the highest of them and holds them; without, it is an empty
// folder at the top of parentId (or of the list).
export function addFolder(project, title, sourceIds = [], parentId = null) {
  const clean = cleanTitle(title);
  if (!clean || !sourceIds.every(id => project.sources.some(source => source.id === id))) throw Error("Invalid folder.");
  const folder = { id: newId(), title: clean };
  const next = { ...project, folders: [...(project.folders ?? []), folder] };
  const tree = cloneTree(treeOf(project));
  const node = { id: folder.id, folder, children: [] };
  const members = flatSources(tree).filter(source => sourceIds.includes(source.id));
  if (members.length) {
    const first = locate(tree, members[0].id);
    first.list.splice(first.index, 0, node);
    for (const source of members) {
      const hit = locate(tree, source.id);
      hit.list.splice(hit.index, 1);
      node.children.push(hit.node);
    }
  } else {
    const parent = parentId ? locate(tree, parentId) : null;
    if (parentId && !parent?.node.children) throw Error("Invalid folder.");
    if (parentId && folderLevel(tree, parentId) + 1 >= MAX_DEPTH) throw Error(`Folders nest at most ${MAX_DEPTH} deep.`);
    (parent ? parent.node.children : tree).unshift(node);
  }
  return { project: setTree(next, tree), folder };
}
// Puts a source (or folder) at the bottom of a folder, or takes it out (null): it then sits just below the folder
// it was in.
export function moveToFolder(project, id, folderId) {
  const tree = treeOf(project);
  const hit = locate(tree, id);
  if (!hit || (folderId && !project.folders?.some(folder => folder.id === folderId))) throw Error("Invalid folder.");
  if ((hit.parent?.id ?? null) === (folderId ?? null)) return project;
  if (folderId) return moveNode(project, id, folderId, Infinity);
  const outer = locate(tree, hit.parent.id);
  return moveNode(project, id, outer.parent?.id ?? null, outer.index + 1);
}
// A copy of a source, just below it: same data and style, its own id, visibility and filters.
export function duplicateSource(project, sourceId) {
  const source = project.sources.find(item => item.id === sourceId);
  if (!source) throw Error("Unknown source.");
  const copy = { ...structuredClone(source), id: newId() };
  copy.dataset.title = cleanTitle(`${source.dataset.title} (copy)`);
  const next = { ...project, sources: [...project.sources, copy] };
  const tree = cloneTree(treeOf(project));
  const at = locate(tree, sourceId);
  at.list.splice(at.index + 1, 0, { id: copy.id, source: copy });
  return { project: setTree(next, tree), source: copy };
}
export function renameFolder(project, folderId, title) {
  const clean = cleanTitle(title);
  const folder = project.folders?.find(item => item.id === folderId);
  if (!folder || !clean || clean === folder.title) return project;
  return { ...project, folders: project.folders.map(item => item === folder ? { ...item, title: clean } : item), revision: project.revision + 1 };
}
export function setFolderCollapsed(project, folderId, collapsed) {
  const folder = project.folders?.find(item => item.id === folderId);
  if (!folder || Boolean(folder.collapsed) === collapsed) return project;
  const changed = { ...folder };
  if (collapsed) changed.collapsed = true;
  else delete changed.collapsed;
  return { ...project, folders: project.folders.map(item => item === folder ? changed : item), revision: project.revision + 1 };
}
// The folder goes; what it held takes its place.
export function removeFolder(project, folderId) {
  if (!project.folders?.some(folder => folder.id === folderId)) return project;
  const tree = cloneTree(treeOf(project));
  const hit = locate(tree, folderId);
  hit.list.splice(hit.index, 1, ...hit.node.children);
  const next = { ...project, folders: project.folders.filter(folder => folder.id !== folderId) };
  if (!next.folders.length) delete next.folders;
  return setTree(next, tree);
}

// Renames one source (its data set); the name is shown in the list and in exports.
export function renameSource(project, sourceId, title) {
  const source = project.sources.find(item => item.id === sourceId);
  const clean = String(title ?? "").replace(/\s+/g, " ").trim().slice(0, TITLE_LIMIT);
  if (!source || !clean || clean === source.dataset.title) return project;
  return replaceDataset(project, sourceId, { ...source.dataset, title: clean });
}

export function moveLayer(project, key, step) {
  const layerOrder = stackedLayers(project).map(entry => entry.key);
  const index = layerOrder.indexOf(key);
  const next = index + step;
  if (index < 0 || ![-1, 1].includes(step) || next < 0 || next >= layerOrder.length)
    return project;
  [layerOrder[index], layerOrder[next]] = [layerOrder[next], layerOrder[index]];
  return { ...project, layerOrder, revision: project.revision + 1 };
}

export function inventory(project) {
  return project.sources.flatMap((source) =>
    source.dataset.layers.map((layer) => ({
      key: layerKey(source, layer),
      name: layer.label,
      source: source.dataset.title,
      group: layer.group || "",
      visible: layer.visible !== false,
    })),
  );
}

// Shared by the editor and external clients. A proposal never mutates its input.
export function propose(project, revision, edits, mappings = []) {
  if (revision !== project.revision)
    throw Error("The project changed. Refresh the proposal.");
  if (!Array.isArray(edits) || (!edits.length && !mappings.length))
    throw Error("No layer change found.");
  const next = structuredClone(project);
  const layers = new Map(
    next.sources.flatMap((s) =>
      s.dataset.layers.map((l) => [layerKey(s, l), l]),
    ),
  );
  for (const edit of edits) {
    const layer = layers.get(edit.key);
    if (
      !layer ||
      typeof edit.visible !== "boolean" ||
      typeof edit.group !== "string" ||
      edit.group.length > 100
    )
      throw Error("Invalid layer proposal.");
    if (edit.style !== undefined) {
      validateLayer({ ...layer, style: edit.style });
      layer.style = structuredClone(edit.style);
    }
    layer.visible = edit.visible;
    layer.group = edit.group.trim();
    if (layer.group && !next.groups.includes(layer.group))
      next.groups.push(layer.group);
  }
  for (const mapping of mappings) {
    const source = next.sources.find((s) => s.id === mapping.source);
    if (!source?.dataset.metadata?.tableMapping)
      throw Error("Unknown table.");
    const d = source.dataset,
      fields = new Set(d.details.fields.map((f) => f.field));
    if (!fields.has(mapping.title) ||
        ![mapping.lat, mapping.lon].every(field => field === "" || fields.has(field)))
      throw Error("The proposed column was not found.");
    if (mapping.lat && mapping.lat === mapping.lon)
      throw Error("Choose different columns for latitude and longitude.");
    const mapped = tableDataset(
      d.title,
      Object.values(d.records.rows),
      mapping,
      [...fields],
    );
    source.dataset = withEstimates({
      ...d,
      data: mapped.data,
      details: { ...d.details, titleField: mapped.details.titleField },
      metadata: { ...d.metadata, tableMapping: mapped.metadata.tableMapping },
    });
  }
  next.revision++;
  return pruneLayerOrder(next);
}

// Plain GeoJSON files and tables come in with one stock colour. Each of their layers takes a colour of the data
// palette that the map does not use yet, so two layers never share a colour and none looks like the interface
// accent. Packages keep their own colours, even when one of them is a stock colour.
const STOCK_COLORS = new Set(["#397bb2", "#287a71"]);
const freshImport = dataset => dataset.id === "imported" || Boolean(dataset.metadata?.tableMapping);
function paletteDefaults(dataset, used) {
  if (!freshImport(dataset)) return;
  for (const layer of dataset.layers) {
    if (!STOCK_COLORS.has(layer.style?.color) || layer.style.colorField) continue;
    let index = 0;
    while (index < 12 && used.has(paletteColor(index))) index++;
    layer.style.color = paletteColor(index < 12 ? index : used.size);
    used.add(layer.style.color);
  }
}
export function addSources(project, datasets, [mode, targetId] = ["new"]) {
  if (!["new", "merge", "replace"].includes(mode)) throw Error("Invalid import mode.");
  let target;
  if (mode !== "new" && datasets.some(isSavedTable)) {
    target = project.sources.find(source => source.id === targetId && isSavedCollection(source.dataset));
    if (!target) throw Error("The target source for the saved places was not found.");
  }
  const combined = combineSavedLists(datasets, target?.dataset, mode);
  const replacement = target ? combined.pop() : undefined;
  const used = new Set(project.sources.flatMap(source => source.dataset.layers.map(layer => layer.style?.color)));
  combined.forEach(dataset => paletteDefaults(dataset, used));
  const next = {
    ...project,
    sources: [
      ...project.sources.map(source => source === target ? { ...source, dataset: replacement } : source),
      ...workspace(combined).sources,
    ],
    revision: project.revision + 1,
  };
  return pruneLayerOrder(next);
}

// Swaps one source's dataset (e.g. a repaired table), dropping layer-order entries for layers it no longer has.
export function replaceDataset(project, sourceId, dataset) {
  if (!project.sources.some(source => source.id === sourceId)) throw Error("Source not found.");
  return pruneLayerOrder({
    ...project,
    sources: project.sources.map(source => (source.id === sourceId ? { ...source, dataset: validate(structuredClone(dataset)) } : source)),
    revision: project.revision + 1,
  });
}

function pruneLayerOrder(project) {
  if (project.layerOrder) {
    const keys = new Set(layerEntries(project).map(entry => entry.key));
    project.layerOrder = project.layerOrder.filter(key => keys.has(key));
    if (!project.layerOrder.length) delete project.layerOrder;
  }
  return project;
}

/** Remove a source from the draft, without touching its original file. */
export function removeSource(project, sourceId) {
  if (!project.sources.some(s => s.id === sourceId))
    throw Error("Unknown source.");
  const next = structuredClone(project);
  next.sources = next.sources.filter(s => s.id !== sourceId);
  const used = new Set(next.sources.flatMap(s => s.dataset.layers.map(l => l.group)));
  next.groups = next.groups.filter(g => used.has(g));
  if (next.tree) next.tree = rawTree(treeOf(next));
  return pruneLayerOrder(next);
}

// The datasets of the examples marked as starters, which a fresh install opens ("World countries" is not one:
// "Countries and major cities" has it too). An example that cannot be fetched or read is skipped.
export async function starterDatasets(examples, load = fetch) {
  const loaded = await Promise.all(examples.filter(example => example.starter).map(async ({ path }) => {
    try {
      const response = await load(path);
      if (!response.ok) return [];
      const raw = await response.json();
      return raw.format === "maptory-workspace" ? checkWorkspace(raw).sources.map(source => source.dataset) : [validate(raw)];
    } catch {
      return [];
    }
  }));
  return loaded.flat();
}
