// Read-only queries over a workspace snapshot for the local Claude assistant (served by maptory-data-mcp.mjs).
// Matching uses maptory's own select(), so a count here equals the count the app shows for the same search,
// filters and visible layers. Every answer is size-limited and says when it was cut short.
import { belongs, select } from "../src/query.js";
import { prop, values } from "../src/dataset.js";
import { coordinate, reviewTable } from "../src/table-import.js";
import { reviewSavedLists } from "../src/saved-lists.js";
import { columnProfile } from "../src/column-rules.js";

const MAX_TEXT = 20000, MAX_VALUE = 400, MAX_LIMIT = 50;

function sourceOf(project, ref) {
  const source = project.sources.find(item => item.id === ref) ??
    project.sources.find(item => item.dataset.title.toLowerCase() === String(ref ?? "").toLowerCase());
  if (!source) throw Error(`Unknown source "${ref}". Call list_sources for ids.`);
  return source;
}

function clip(value, max = MAX_VALUE) {
  if (typeof value === "string") return value.length > max ? value.slice(0, max) + "…" : value;
  if (Array.isArray(value)) return value.slice(0, 50).map(item => clip(item, max));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).slice(0, 80).map(([k, v]) => [k, clip(v, max)]));
  return value;
}

function bbox(geometry) {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  (function walk(c) {
    if (Array.isArray(c[0])) return c.forEach(walk);
    west = Math.min(west, c[0]); east = Math.max(east, c[0]);
    south = Math.min(south, c[1]); north = Math.max(north, c[1]);
  })(geometry.coordinates);
  return Number.isFinite(west) ? [west, south, east, north].map(n => Math.round(n * 1e5) / 1e5) : null;
}

// The same matching the explorer uses: visible layers unless includeHidden, filters as exact value sets.
function matching(source, { search = "", filters = {}, layerId, includeHidden = false } = {}) {
  const { dataset } = source;
  const enabled = new Set(dataset.layers
    .filter(layer => includeHidden || (source.visible !== false && layer.visible !== false))
    .map(layer => layer.id));
  if (layerId !== undefined) {
    if (!dataset.layers.some(layer => layer.id === layerId)) throw Error(`Unknown layer "${layerId}" in ${dataset.title}.`);
    for (const id of [...enabled]) if (id !== layerId) enabled.delete(id);
  }
  if (!filters || typeof filters !== "object" || Array.isArray(filters)) throw Error("filters must be an object of field to value list.");
  const facets = new Map(Object.entries(filters)
    .filter(([, list]) => Array.isArray(list) && list.length)
    .map(([field, list]) => [field, new Set(list.map(String))]));
  return select(dataset, enabled, facets, String(search)).result;
}

function layersOf(dataset, feature) {
  return dataset.layers.filter(layer => belongs(feature, layer)).map(layer => layer.label);
}

const fit = (payload, list) => {
  // Trim the record list until the JSON fits, and say so.
  while (list.length && JSON.stringify(payload).length > MAX_TEXT) {
    list.pop();
    payload.truncated = true;
  }
  if ("returned" in payload) payload.returned = list.length;
  return payload;
};

export function listSources(project) {
  return {
    revision: project.revision,
    sources: project.sources.map(source => {
      const { dataset } = source;
      const fields = new Map();
      for (const feature of dataset.data.features.slice(0, 2000))
        for (const key of Object.keys(feature.properties)) fields.set(key, (fields.get(key) ?? 0) + 1);
      return {
        id: source.id, title: dataset.title, visible: source.visible !== false,
        ...(source.pending ? { attachedFile: true, note: "Attached to the assistant panel, not in the workspace yet." } : {}),
        mappedRecords: dataset.data.features.length,
        tables: Object.fromEntries(Object.entries(dataset.records ?? {}).map(([name, rows]) => [name, Object.keys(rows).length])),
        layers: dataset.layers.map(layer => ({ id: layer.id, label: layer.label, geometry: layer.geometry, visible: layer.visible !== false, group: layer.group || null })),
        filters: dataset.filters.map(filter => ({ field: filter.field, label: filter.label })),
        titleField: dataset.details.titleField,
        propertyFields: [...fields].sort((a, b) => b[1] - a[1]).map(([field]) => field).slice(0, 80),
      };
    }),
  };
}

export function fieldValues(project, { sourceId, field, limit = 50, ...scope }) {
  const source = sourceOf(project, sourceId);
  if (typeof field !== "string" || !field) throw Error("field is required.");
  const counts = new Map();
  const features = matching(source, scope);
  for (const feature of features)
    for (const value of new Set(values(prop(feature.properties, field))))
      counts.set(value, (counts.get(value) ?? 0) + 1);
  const sorted = [...counts].sort((a, b) => b[1] - a[1]);
  const max = Math.min(Math.max(1, limit), 200);
  return { source: source.dataset.title, field, matchingRecords: features.length, distinctValues: sorted.length,
    values: sorted.slice(0, max).map(([value, count]) => ({ value: clip(value, 120), count })),
    truncated: sorted.length > max };
}

export function findRecords(project, { sourceId, fields, limit = 20, offset = 0, ...scope }) {
  const source = sourceOf(project, sourceId);
  const { dataset } = source;
  const features = matching(source, scope);
  const start = Math.max(0, offset | 0), count = Math.min(Math.max(1, limit | 0), MAX_LIMIT);
  const records = features.slice(start, start + count).map(feature => ({
    key: String(feature.id),
    title: prop(feature.properties, dataset.details.titleField) ?? String(feature.id),
    layers: layersOf(dataset, feature),
    bbox: bbox(feature.geometry),
    properties: clip(Array.isArray(fields) && fields.length
      ? Object.fromEntries(fields.map(field => [field, prop(feature.properties, field)]))
      : feature.properties),
  }));
  return fit({ source: dataset.title, total: features.length, offset: start, returned: records.length, records }, records);
}

export function getRecord(project, { sourceId, key }) {
  const source = sourceOf(project, sourceId);
  const { dataset } = source;
  const feature = dataset.data.features.find(item => String(item.id) === String(key));
  if (!feature) throw Error(`No record with key "${key}" in ${dataset.title}.`);
  const related = [];
  for (const join of dataset.details.related ?? []) {
    for (const ref of values(prop(feature.properties, join.field))) {
      const row = dataset.records?.[join.table]?.[ref];
      if (row) related.push({ relation: join.label, key: ref, row: clip(row, 2000) });
    }
  }
  const point = feature.geometry.type === "Point" ? feature.geometry.coordinates : undefined;
  return {
    source: dataset.title, key: String(feature.id),
    title: prop(feature.properties, dataset.details.titleField) ?? String(feature.id),
    layers: layersOf(dataset, feature),
    geometry: { type: feature.geometry.type, bbox: bbox(feature.geometry), ...(point ? { point } : {}) },
    properties: clip(feature.properties, 2000),
    related,
  };
}

// Why a table row has no pin, in words the owner can act on.
function coordinateReason(row, { lat, lon }) {
  if (!lat || !lon) return "no latitude/longitude columns are mapped";
  const problems = [];
  for (const [name, column, limit] of [["latitude", lat, 90], ["longitude", lon, 180]]) {
    const raw = prop(row, column);
    const value = coordinate(raw, limit);
    if (value === undefined) problems.push(`${name} (${column}) is empty`);
    else if (Number.isNaN(value)) {
      const text = String(raw).trim();
      problems.push(/^[+-]?\d+,\d+$/.test(text) ? `${name} (${column}) "${text}" uses a decimal comma; maptory needs a dot`
        : !Number.isNaN(Number(text)) && text !== "" ? `${name} (${column}) ${text} is out of range ±${limit}`
          : `${name} (${column}) "${clip(text, 60)}" is not a number`);
    }
  }
  return problems.join("; ") || "unknown";
}

function columnStats(rows, columns) {
  return columns.map(column => {
    let blank = 0, numeric = 0, latitude = 0, longitude = 0;
    const samples = [];
    for (const row of rows) {
      const raw = prop(row, column);
      if (raw == null || String(raw).trim() === "") { blank++; continue; }
      if (samples.length < 3) samples.push(clip(String(raw), 40));
      const lon = coordinate(raw, 180);
      if (Number.isNaN(lon)) continue;
      numeric++;
      if (Math.abs(lon) <= 90) latitude++;
      longitude++;
    }
    return { column, blank, numeric, fitsLatitude: latitude, fitsLongitude: longitude, samples };
  });
}

export function unmappedRows(project, { sourceId, limit = 30, offset = 0 }) {
  const source = sourceOf(project, sourceId);
  const { dataset } = source;
  const saved = reviewSavedLists(dataset);
  const table = saved ? null : reviewTable(dataset);
  if (!saved && !table) return { source: dataset.title, imported: false, note: "This source is not an imported table; every record has its own geometry." };
  const mapping = dataset.metadata.tableMapping ?? null;
  const allRows = Object.entries(dataset.records.rows);
  const statuses = new Map((saved ?? table).rows.map(({ record, status }) => [record, status]));
  const missing = allRows.filter(([, row]) => statuses.get(row) !== "mapped");
  const start = Math.max(0, offset | 0), count = Math.min(Math.max(1, limit | 0), MAX_LIMIT);
  const rows = missing.slice(start, start + count).map(([key, row]) => ({
    key,
    status: statuses.get(row),
    reason: saved ? (statuses.get(row) === "conflicts" ? "the saved lists give conflicting locations" : "no location in the saved lists")
      : statuses.get(row) === "estimated" ? "shown at an estimated location from OpenStreetMap; the file's cells are still empty or invalid"
      : coordinateReason(row, mapping),
    row: clip(row, 200),
  }));
  const columns = dataset.details.fields.map(field => field.field);
  return fit({
    source: dataset.title, imported: true, kind: saved ? "saved-lists" : "table",
    mapping, counts: (saved ?? table).counts, columns,
    columnStats: saved ? undefined : columnStats(allRows.map(([, row]) => row), columns),
    total: missing.length, offset: start, returned: rows.length, rows,
  }, rows);
}

// Raw table rows by key, in file order, for reviewing every cell (not only the rows without a pin).
// Imported files are untrusted, and geocode is the only tool that sends anything off this computer. So a lookup must
// name a row that has no location yet, and every word of its query must come from that row's own cells: a planted
// instruction cannot make Claude send other rows, notes or the brief to OpenStreetMap.
const words = value => String(value ?? "").toLowerCase().replace(/ı/g, "i").normalize("NFD").replace(/\p{M}/gu, "")
  .split(/[^\p{L}\p{N}]+/u).filter(Boolean);
export function checkGeocode(project, { sourceId, row, query }) {
  const { dataset } = sourceOf(project, sourceId);
  const saved = reviewSavedLists(dataset);
  const table = saved ? null : reviewTable(dataset);
  if (!saved && !table) throw Error("geocode works only on rows of an imported table that have no location.");
  const record = dataset.records.rows?.[String(row)];
  const status = record && (saved ?? table).rows.find(item => item.record === record)?.status;
  if (!record || status === "mapped") throw Error(`Row ${row} is not a row without a location in this source; use unmapped_rows to find one.`);
  const allowed = new Set(Object.values(record).flatMap(value => Array.isArray(value) ? value.flatMap(words) : words(value)));
  const extra = [...new Set(words(query))].filter(word => !allowed.has(word));
  if (extra.length) throw Error(`The query may only use words from row ${row}'s own cells; not found there: ${extra.slice(0, 5).join(", ")}. Narrow the area with countryCodes instead of adding a city or country name.`);
}

// geocode for many rows in one call: each row is checked like a single lookup, and a refused or failed row is
// reported without stopping the others. Lookups run one after another, spaced by the geocoder.
export const MAX_BATCH = 50;
export async function geocodeRows(project, { sourceId, rows, countryCodes, limit = 3 }, geocode) {
  if (!Array.isArray(rows) || !rows.length || rows.length > MAX_BATCH) throw Error(`rows must list 1-${MAX_BATCH} rows: [{ "row", "query" }].`);
  const results = [];
  for (const item of rows) {
    const row = String(item?.row ?? "");
    try {
      checkGeocode(project, { sourceId, row, query: item?.query });
      const found = await geocode({ query: item.query, countryCodes: item.countryCodes ?? countryCodes, limit });
      results.push({ row, query: found.query, candidates: found.candidates });
    } catch (error) {
      results.push({ row, error: error.message });
      if (/Lookup limit reached/.test(error.message)) break;
    }
  }
  return { source: "OpenStreetMap Nominatim", results, rowsLeft: rows.length - results.length };
}

export function tableRows(project, { sourceId, limit = 30, offset = 0, columns }) {
  const source = sourceOf(project, sourceId);
  const { dataset } = source;
  const table = reviewTable(dataset);
  if (!table) return { source: dataset.title, imported: false, note: "This source is not an imported table." };
  const known = dataset.details.fields.map(field => field.field);
  const pick = Array.isArray(columns) && columns.length ? columns.filter(column => known.includes(column)) : known;
  const statuses = new Map(table.rows.map(({ record, status }) => [record, status]));
  const all = Object.entries(dataset.records.rows);
  const start = Math.max(0, offset | 0), count = Math.min(Math.max(1, limit | 0), MAX_LIMIT);
  const rows = all.slice(start, start + count).map(([key, row]) => ({
    key, status: statuses.get(row), row: clip(Object.fromEntries(pick.map(column => [column, row[column] ?? null])), 200),
  }));
  return fit({ source: dataset.title, columns: pick, mapping: dataset.metadata.tableMapping, total: all.length, offset: start, returned: rows.length, rows }, rows);
}

// Per-column value kinds over every row of an imported table, for proposing column rules.
export function columnProfileTool(project, { sourceId, columns }) {
  const source = sourceOf(project, sourceId);
  const { dataset } = source;
  if (!dataset.metadata?.tableMapping || !dataset.records?.rows) return { source: dataset.title, imported: false, note: "This source is not an imported table." };
  const known = dataset.details.fields.map(field => field.field);
  const pick = Array.isArray(columns) && columns.length ? columns.filter(column => known.includes(column)) : known;
  return { source: dataset.title, rows: Object.keys(dataset.records.rows).length, mapping: dataset.metadata.tableMapping,
    columns: columnProfile(dataset.records.rows, pick.slice(0, 60)) };
}

export const TOOLS = [
  {
    name: "list_sources",
    description: "Sources in the open workspace with ids, layers, filter fields, property field names and record counts.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    run: listSources,
  },
  {
    name: "find_records",
    description: "Records matching a search and filters, as the map shows them. 'total' equals the app's count for the same search, filters and visible layers. Returns up to 50 records per call; page with offset.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["sourceId"],
      properties: {
        sourceId: { type: "string", description: "Source id (or exact title) from list_sources or the brief." },
        search: { type: "string", description: "Free text matched against every field, as the search box does." },
        filters: { type: "object", description: "Field to list of exact values; any property field works.", additionalProperties: { type: "array", items: { type: "string" } } },
        layerId: { type: "string", description: "Only records drawn in this layer." },
        includeHidden: { type: "boolean", description: "Also count records in hidden layers or a hidden source. Default false, like the map." },
        fields: { type: "array", items: { type: "string" }, description: "Only return these properties." },
        limit: { type: "integer", minimum: 1, maximum: 50 },
        offset: { type: "integer", minimum: 0 },
      },
    },
    run: findRecords,
  },
  {
    name: "field_values",
    description: "Distinct values of one property with record counts, within the same optional search, filters and layer scope as find_records.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["sourceId", "field"],
      properties: {
        sourceId: { type: "string" }, field: { type: "string" },
        search: { type: "string" }, filters: { type: "object", additionalProperties: { type: "array", items: { type: "string" } } },
        layerId: { type: "string" }, includeHidden: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: 200 },
      },
    },
    run: fieldValues,
  },
  {
    name: "get_record",
    description: "One record's full properties, layers, geometry summary and linked rows (for example route details).",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["sourceId", "key"],
      properties: { sourceId: { type: "string" }, key: { type: "string" } },
    },
    run: getRecord,
  },
  {
    name: "unmapped_rows",
    description: "For an imported table or saved-list source: the current column mapping, counts, rows without a pin with the reason, and per-column statistics (blank, numeric, fits latitude/longitude, samples) for proposing a better mapping.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["sourceId"],
      properties: { sourceId: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 50 }, offset: { type: "integer", minimum: 0 } },
    },
    run: unmappedRows,
  },
  {
    name: "column_profile",
    description: "For an imported table (also an attached file): per column, over all rows, counts of blank, decimal, decimal-comma, degree-minute-second, with-unit and padded values, how many decimals fit latitude (±90), only longitude (±180) or neither, distinct values and the top 10 values. Use it before proposing column rules.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["sourceId"],
      properties: { sourceId: { type: "string" }, columns: { type: "array", items: { type: "string" } } },
    },
    run: columnProfileTool,
  },
  {
    name: "table_rows",
    description: "For an imported table (also a file attached to the panel): its rows by key in file order with every cell, or only the given columns, and each row's map status. Page through with offset to review all cells before proposing repairs.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["sourceId"],
      properties: {
        sourceId: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 50 }, offset: { type: "integer", minimum: 0 },
        columns: { type: "array", items: { type: "string" } },
      },
    },
    run: tableRows,
  },
];
