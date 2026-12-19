import { prop, validate } from "./dataset.js";
import { googlePin, googlePlaceKey } from "./google-maps.js";
import { newId } from "./id.js";

const title = "Saved places";
const colors = ["#287a71", "#a44e28", "#815783", "#346c9e", "#927026"];

export function isSavedTable(dataset) {
  const fields = dataset.details.fields.map(field => field.field);
  return dataset.metadata?.tableMapping && dataset.records?.rows &&
    ["Title", "Note", "URL"].every(field => fields.includes(field));
}

export function isSavedCollection(dataset) {
  return dataset.metadata?.savedListsVersion === 1 ||
    (dataset.title === title && dataset.records?.rows && dataset.layers.length &&
      dataset.layers.every(layer => layer.where?.field === "memberships"));
}

function coordinates(value) {
  if (Array.isArray(value) && value.length === 2 &&
      value.every(Number.isFinite) && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90)
    return value;
  return undefined;
}

function readTable(dataset, index) {
  const id = dataset.id;
  const layer = {
    id,
    label: dataset.title,
    geometry: "Point",
    where: { field: "memberships", values: [id] },
    style: { color: colors[index % colors.length] },
  };
  const features = new Map(dataset.data.features.map(feature => [String(feature.id), feature.geometry.coordinates]));
  const rows = Object.entries(dataset.records.rows).map(([rowId, row]) => ({
    row,
    coordinates: coordinates(features.get(rowId)),
  }));
  return { layer, rows };
}

function readCollection(dataset) {
  const lists = new Map(dataset.layers.map(layer => [layer.id, { layer, rows: [] }]));
  const previous = new Map(dataset.data.features.map(feature => [String(feature.id), feature.geometry.coordinates]));
  const legacy = dataset.metadata?.savedListsVersion !== 1;
  for (const [id, place] of Object.entries(dataset.records?.rows ?? {})) {
    if (!Array.isArray(place.entries) || !place.entries.length) throw Error("The source rows of the saved places could not be read.");
    let known = legacy ? coordinates(previous.get(id)) : undefined;
    for (const entry of place.entries) {
      if (!entry || typeof entry !== "object")
        throw Error("The source rows of the saved places could not be read.");
      if (legacy) {
        const { list, ...row } = entry;
        const matches = (place.memberships ?? []).filter(key => lists.get(key)?.layer.label === list);
        if (matches.length !== 1) throw Error("The list id in the old copy is ambiguous. Add it as a new source.");
        const pin = coordinates(googlePin(row.URL).map(Number)) ?? known;
        lists.get(matches[0]).rows.push({ row, coordinates: pin });
        known = undefined;
      } else {
        const list = lists.get(entry.listId);
        if (!list || !entry.row || typeof entry.row !== "object" || Array.isArray(entry.row))
          throw Error("The source rows of the saved places could not be read.");
        list.rows.push({ row: entry.row, coordinates: coordinates(entry.coordinates), rowIndex: entry.rowIndex });
      }
    }
  }
  for (const list of lists.values()) {
    list.rows.sort((a, b) => (a.rowIndex ?? 0) - (b.rowIndex ?? 0));
    for (const entry of list.rows) delete entry.rowIndex;
  }
  return [...lists.values()];
}

// Compare full normalized rows, preserving repeated occurrences within a source list.
function signature(entry) {
  return JSON.stringify(entry, (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
      : value,
  );
}

function mergeRows(existing, incoming) {
  const counts = new Map();
  for (const entry of existing) {
    const key = signature(entry);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return existing.concat(incoming.filter(entry => {
    const key = signature(entry);
    const remaining = counts.get(key) ?? 0;
    if (remaining === 0) return true;
    counts.set(key, remaining - 1);
    return false;
  }));
}

function updateLists(incoming, previous, mode) {
  if (!previous) return incoming;
  const existing = mode === "merge" ? readCollection(previous) : previous.layers.map(layer => ({ layer, rows: [] }));
  const lists = new Map(mode === "merge" ? existing.map(item => [item.layer.id, item]) : []);
  for (const batch of incoming) {
    const matches = existing.filter(item => item.layer.label === batch.layer.label);
    if (matches.length > 1 || incoming.filter(item => item.layer.label === batch.layer.label).length > 1)
      throw Error("Lists with the same name could not be told apart. Add it as a new source.");
    const match = matches[0];
    const updated = match ? { layer: match.layer, rows: mergeRows(match.rows, batch.rows) } : batch;
    lists.set(updated.layer.id, updated);
  }
  return [...lists.values()];
}

function savedDataset(lists, previous) {
  const places = new Map();
  for (const { layer, rows } of lists) {
    for (const [index, entry] of rows.entries()) {
      const row = entry.row;
      const id = googlePlaceKey(prop(row, "URL")) ?? JSON.stringify(["row", layer.id, index]);
      if (!places.has(id)) places.set(id, { entries: [], positions: new Map(), memberships: new Map() });
      const place = places.get(id);
      place.entries.push({
        listId: layer.id, list: layer.label, rowIndex: index, row,
        ...(entry.coordinates && { coordinates: entry.coordinates }),
      });
      place.memberships.set(layer.id, layer.label);
      if (entry.coordinates)
        place.positions.set(JSON.stringify(entry.coordinates), entry.coordinates);
    }
  }
  const features = [], records = [];
  for (const [id, place] of places) {
    const point = place.positions.size === 1 ? place.positions.values().next().value : undefined;
    const status = point ? "mapped" : place.positions.size > 1 ? "conflicts" : "unknown";
    const properties = {
      name: place.entries[0].row.Title,
      memberships: [...place.memberships.keys()],
      lists: [...place.memberships.values()],
      entries: place.entries,
      coordinateStatus: status,
    };
    records.push([id, properties]);
    if (point) features.push({ type: "Feature", id, properties, geometry: { type: "Point", coordinates: point } });
  }
  return validate({
    format: "maptory",
    version: 1,
    id: previous?.id ?? newId(),
    title: previous?.title ?? title,
    ...(previous?.source && { source: previous.source }),
    metadata: { ...previous?.metadata, savedListsVersion: 1 },
    layers: lists.map(list => list.layer),
    filters: [],
    data: { type: "FeatureCollection", features },
    records: { rows: Object.fromEntries(records) },
    details: {
      titleField: "name",
      fields: [
        { field: "lists", label: "Lists" },
        { field: "entries", label: "Source records" },
      ],
    },
  });
}

export function combineSavedLists(datasets, previous, mode = "new") {
  const saved = datasets.filter(isSavedTable).map(readTable);
  if (!saved.length) return datasets;
  const ordinary = datasets.filter(dataset => !isSavedTable(dataset));
  return [...ordinary, savedDataset(updateLists(saved, previous, mode), previous)];
}


export function reviewSavedLists(dataset) {
  if (dataset.metadata?.savedListsVersion !== 1) return null;
  const counts = { mapped: 0, unknown: 0, conflicts: 0 };
  const features = new Set(dataset.data.features.map(feature => String(feature.id)));
  const rows = Object.entries(dataset.records?.rows ?? {}).map(([id, record]) => {
    const status = features.has(id) ? "mapped" : record.coordinateStatus === "conflicts" ? "conflicts" : "unknown";
    counts[status]++;
    return { status, record };
  });
  return { counts, rows };
}
