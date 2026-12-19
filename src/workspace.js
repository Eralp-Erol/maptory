import { tableDataset } from "./table-import.js";
import { validate, validateLayer } from "./dataset.js";
import { combineSavedLists, isSavedCollection, isSavedTable } from "./saved-lists.js";
import { withEstimates } from "./repair.js";

export function workspace(datasets) {
  return {
    format: "maptory-workspace",
    version: 1,
    sources: datasets.map((dataset) => ({
      id: crypto.randomUUID(),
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
  if (project.layerOrder !== undefined) {
    const keys = new Set(layerEntries(project).map(entry => entry.key));
    if (!Array.isArray(project.layerOrder) || !project.layerOrder.every(key => keys.delete(key)))
      throw Error("Invalid layer order.");
  }
  return project;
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

export function addSources(project, datasets, [mode, targetId] = ["new"]) {
  if (!["new", "merge", "replace"].includes(mode)) throw Error("Invalid import mode.");
  let target;
  if (mode !== "new" && datasets.some(isSavedTable)) {
    target = project.sources.find(source => source.id === targetId && isSavedCollection(source.dataset));
    if (!target) throw Error("The target source for the saved places was not found.");
  }
  const combined = combineSavedLists(datasets, target?.dataset, mode);
  const replacement = target ? combined.pop() : undefined;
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
  return pruneLayerOrder(next);
}
