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
  // Folders are optional too: a folder holds whole sources ({ id, title, collapsed? }), named on each source.
  if (project.folders !== undefined) {
    if (!Array.isArray(project.folders)) throw Error("Invalid folders.");
    const folders = new Set();
    for (const folder of project.folders) {
      if (typeof folder?.id !== "string" || !folder.id || folders.has(folder.id) ||
          typeof folder.title !== "string" || !folder.title.trim() || folder.title.length > TITLE_LIMIT ||
          (folder.collapsed !== undefined && typeof folder.collapsed !== "boolean"))
        throw Error("Invalid folder.");
      folders.add(folder.id);
    }
    for (const source of project.sources)
      if (source.folder !== undefined && !folders.has(source.folder)) throw Error("Unknown folder.");
  } else if (project.sources.some(source => source.folder !== undefined)) throw Error("Unknown folder.");
  if (project.layerOrder !== undefined) {
    const keys = new Set(layerEntries(project).map(entry => entry.key));
    if (!Array.isArray(project.layerOrder) || !project.layerOrder.every(key => keys.delete(key)))
      throw Error("Invalid layer order.");
  }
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

// The Layers list as entries, the one drawn on top first: a source on its own, or a folder with its sources. A
// folder sits where its top source is drawn; its sources are kept next to each other in the drawing order.
export function listEntries(project) {
  const folders = new Map((project.folders ?? []).map(folder => [folder.id, folder]));
  const entries = [], byFolder = new Map();
  for (const source of sourceOrder(project)) {
    const folder = folders.get(source.folder);
    if (!folder) { entries.push({ id: source.id, source }); continue; }
    let entry = byFolder.get(folder.id);
    if (!entry) byFolder.set(folder.id, entry = { id: folder.id, folder, sources: [] }), entries.push(entry);
    entry.sources.push(source);
  }
  return entries;
}
const flatten = entries => entries.flatMap(entry => entry.source ? [entry.source] : entry.sources);

// Draws the sources in this order, top first. Each source's layers keep their order among themselves.
function drawInOrder(project, list) {
  const stack = stackedLayers(project);
  const sources = [...list].reverse();
  const layerOrder = sources.flatMap(source => stack.filter(entry => entry.source.id === source.id).map(entry => entry.key));
  return { ...project, sources, layerOrder, revision: project.revision + 1 };
}
// Folders without sources go away, and a folder's sources are drawn next to each other.
function tidyFolders(project) {
  if (!project.folders) return project;
  const used = new Set(project.sources.map(source => source.folder).filter(Boolean));
  const folders = project.folders.filter(folder => used.has(folder.id));
  const next = { ...project, folders };
  if (!folders.length) delete next.folders;
  return next;
}
function regroup(project) {
  const next = tidyFolders(project);
  return next.folders ? drawInOrder(next, flatten(listEntries(next))) : next;
}

// Moves a source to a place in its part of the list: among its folder's sources when it is in a folder, else
// among the list's entries (sources and folders). A source higher in the list is drawn above those below it.
export function moveSource(project, sourceId, index) {
  const entries = listEntries(project);
  const folder = entries.find(entry => entry.sources?.some(source => source.id === sourceId));
  const list = folder ? folder.sources : entries;
  const from = list.findIndex(item => item.id === sourceId);
  const to = Math.max(0, Math.min(index, list.length - 1));
  if (from < 0 || from === to) return project;
  list.splice(to, 0, ...list.splice(from, 1));
  return drawInOrder(project, flatten(entries));
}
// Moves a whole folder to a place among the list's entries.
export function moveFolder(project, folderId, index) {
  const entries = listEntries(project);
  const from = entries.findIndex(entry => entry.folder?.id === folderId);
  const to = Math.max(0, Math.min(index, entries.length - 1));
  if (from < 0 || from === to) return project;
  entries.splice(to, 0, ...entries.splice(from, 1));
  return drawInOrder(project, flatten(entries));
}

const cleanTitle = title => String(title ?? "").replace(/\s+/g, " ").trim().slice(0, TITLE_LIMIT);
// A new folder holding these sources. It takes the place of the highest of them.
export function addFolder(project, title, sourceIds) {
  const clean = cleanTitle(title);
  const members = new Set(sourceIds);
  if (!clean || !members.size || ![...members].every(id => project.sources.some(source => source.id === id)))
    throw Error("Invalid folder.");
  const folder = { id: newId(), title: clean };
  const next = {
    ...project,
    folders: [...(project.folders ?? []), folder],
    sources: project.sources.map(source => members.has(source.id) ? { ...source, folder: folder.id } : source),
  };
  return { project: regroup(next), folder };
}
// Puts a source into a folder (at the folder's bottom), or takes it out (null): it then sits just below the folder.
export function moveToFolder(project, sourceId, folderId) {
  const source = project.sources.find(item => item.id === sourceId);
  if (!source || (folderId && !project.folders?.some(folder => folder.id === folderId))) throw Error("Invalid folder.");
  if ((source.folder ?? null) === (folderId ?? null)) return project;
  const order = flatten(listEntries(project));
  const was = order.indexOf(source);
  const list = order.filter(item => item !== source);
  const moved = { ...source };
  if (folderId) moved.folder = folderId;
  else delete moved.folder;
  const anchor = folderId ?? source.folder;
  const members = list.filter(item => item.folder === anchor);
  // The last source leaving its folder stays where it was.
  const at = members.length ? list.indexOf(members.at(-1)) + 1 : was;
  list.splice(at, 0, moved);
  const next = { ...project, sources: project.sources.map(item => item === source ? moved : item) };
  return regroup(drawInOrder(next, list));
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
// The folder goes; its sources stay where they are, outside any folder.
export function removeFolder(project, folderId) {
  if (!project.folders?.some(folder => folder.id === folderId)) return project;
  const next = {
    ...project,
    sources: project.sources.map(source => {
      if (source.folder !== folderId) return source;
      const { folder, ...rest } = source;
      return rest;
    }),
    revision: project.revision + 1,
  };
  return tidyFolders(next);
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
  return pruneLayerOrder(tidyFolders(next));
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
