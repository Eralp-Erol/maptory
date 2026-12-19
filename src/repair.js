// Cell repairs to an imported table, proposed by the assistant and checked here before Studio previews them.
// The file's own values are never lost: every edit is kept in metadata.assistantRepairs with its old value,
// and a corrected CSV can be downloaded with a column that says what changed in each row.
import { reviewTable, tableDataset } from "./table-import.js";
import { applyRules, checkRules, RULE_LABELS } from "./column-rules.js";

// Estimated locations: features flagged with this property, drawn in their own layer with a ring marker.
export const ESTIMATE_FIELD = "maptory:location";
export const ESTIMATE_VALUE = "estimated";
export const ESTIMATE_LAYER = "estimated";
export const ESTIMATE_SOURCE = "OpenStreetMap Nominatim";
const isEstimate = feature => feature.properties?.[ESTIMATE_FIELD] === ESTIMATE_VALUE;

// Rebuilds a table's estimated features and layers from metadata.assistantEstimates. An estimate is dropped once
// its row has a real location. Safe to call on any dataset; without estimates it removes what it added.
export function withEstimates(dataset) {
  if (!dataset.metadata?.tableMapping) return withFeatureEstimates(dataset);
  const rows = dataset.records?.rows ?? {};
  const features = dataset.data.features.filter(feature => !isEstimate(feature));
  const located = new Set(features.map(feature => String(feature.id)));
  const estimates = (dataset.metadata?.assistantEstimates ?? []).filter(item => rows[item.row] && !located.has(item.row));
  for (const item of estimates)
    features.push({ id: item.row, type: "Feature", properties: { ...rows[item.row], [ESTIMATE_FIELD]: ESTIMATE_VALUE },
      geometry: { type: "Point", coordinates: [item.lon, item.lat] } });
  const ours = where => where?.field === ESTIMATE_FIELD;
  let layers = dataset.layers.filter(layer => layer.id !== ESTIMATE_LAYER)
    .map(layer => (ours(layer.where) && layer.where.not ? (({ where, ...rest }) => rest)(layer) : layer));
  if (estimates.length) {
    const base = layers.find(layer => layer.geometry === "Point" && !layer.where);
    const previous = dataset.layers.find(layer => layer.id === ESTIMATE_LAYER);
    layers = layers.map(layer => (layer.geometry === "Point" && !layer.where
      ? { ...layer, where: { field: ESTIMATE_FIELD, values: [ESTIMATE_VALUE], not: true } } : layer));
    const estimated = previous ?? { id: ESTIMATE_LAYER, label: "Estimated locations", geometry: "Point",
      style: { color: base?.style.color ?? "#287a71", size: 6, marker: "ring" } };
    layers.splice(base ? layers.findIndex(layer => layer.id === base.id) + 1 : layers.length, 0,
      { ...estimated, where: { field: ESTIMATE_FIELD, values: [ESTIMATE_VALUE] } });
  }
  const metadata = { ...dataset.metadata };
  if (estimates.length) metadata.assistantEstimates = estimates;
  else delete metadata.assistantEstimates;
  return { ...dataset, data: { ...dataset.data, features }, layers, metadata };
}

// Datasets that are not tables (e.g. a saved-places package) flag estimates on their own features. Removing an
// estimate there moves the place to records.unlocated, so it stays listed without a pin.
function withFeatureEstimates(dataset) {
  const keep = new Set((dataset.metadata?.assistantEstimates ?? []).map(item => item.row));
  const removed = dataset.data.features.filter(feature => isEstimate(feature) && !keep.has(String(feature.id)));
  if (!removed.length) return dataset;
  const unlocated = { ...(dataset.records?.unlocated ?? {}) };
  for (const feature of removed) {
    const { [ESTIMATE_FIELD]: _, ...properties } = feature.properties;
    unlocated[feature.id] = { ...properties, location_status: "estimate removed", location_reason: "the owner removed the estimated location" };
  }
  const metadata = { ...dataset.metadata };
  const estimates = (metadata.assistantEstimates ?? []).filter(item => keep.has(item.row) && !removed.some(f => String(f.id) === item.row));
  if (estimates.length) metadata.assistantEstimates = estimates;
  else delete metadata.assistantEstimates;
  return { ...dataset, data: { ...dataset.data, features: dataset.data.features.filter(feature => !removed.includes(feature)) },
    records: { ...dataset.records, unlocated }, metadata };
}

// Drops every estimated location of a dataset; the file's own rows are untouched.
export function withoutEstimates(dataset) {
  return withEstimates({ ...dataset, metadata: { ...dataset.metadata, assistantEstimates: [] } });
}

export const MAX_EDITS = 500;
const MAX_VALUE = 2000;

const text = value => (value == null ? "" : String(value));

// Applies a mapping and cell edits to a table dataset and returns a new dataset; the input is untouched.
// Column rules run first, over every row; cell edits then fix single cells. A cell touched by both keeps one repair
// record with the file's original value.
export function repairDataset(dataset, { mapping = {}, edits = [], estimates = [], candidates = [], rules } = {}) {
  const current = dataset.metadata?.tableMapping;
  if (!current || !dataset.records?.rows) throw Error("This source is not a table that can be fixed.");
  if (!Array.isArray(edits) || edits.length > MAX_EDITS) throw Error(`At most ${MAX_EDITS} cell fixes can be proposed.`);
  const fields = dataset.details.fields.map(field => field.field);
  const known = new Set(fields);
  const columns = {
    title: mapping.title || current.title,
    lat: mapping.lat ?? current.lat,
    lon: mapping.lon ?? current.lon,
  };
  if (![columns.title, columns.lat, columns.lon].every(column => column === "" || known.has(column)))
    throw Error("The proposed column was not found.");
  if (columns.lat && columns.lat === columns.lon) throw Error("Choose different columns for latitude and longitude.");

  const checked = checkRules(rules, fields, columns);
  const ruled = applyRules(dataset.records.rows, checked);
  const rows = ruled.rows;
  const seen = new Set(), repairs = [], byCell = new Map();
  for (const change of ruled.changes) {
    const cell = change.row + "\u0000" + change.column, earlier = byCell.get(cell);
    if (earlier) { earlier.after = change.after; earlier.rule += ", " + checked[change.rule].rule; continue; }
    const repair = { row: change.row, column: change.column, before: change.before, after: change.after,
      reason: checked[change.rule].reason || RULE_LABELS[checked[change.rule].rule], rule: checked[change.rule].rule };
    byCell.set(cell, repair);
    repairs.push(repair);
  }
  for (const edit of edits) {
    const row = rows[edit?.row];
    if (!row) throw Error(`Row not found: ${text(edit?.row)}.`);
    if (!known.has(edit.column)) throw Error(`Column not found: ${text(edit.column)}.`);
    if (typeof edit.value !== "string" || edit.value.length > MAX_VALUE) throw Error("Invalid fixed value.");
    const cell = edit.row + "\u0000" + edit.column;
    if (seen.has(cell)) throw Error(`The same cell is fixed twice: row ${edit.row}, ${edit.column}.`);
    seen.add(cell);
    const before = row[edit.column];
    if (text(before) === edit.value) continue;
    row[edit.column] = edit.value;
    const earlier = byCell.get(cell);
    if (earlier) { earlier.after = edit.value; earlier.reason += " · " + text(edit.reason).slice(0, 300); continue; }
    repairs.push({ row: String(edit.row), column: edit.column, before: before ?? null, after: edit.value, reason: text(edit.reason).slice(0, 300) });
  }

  if (!Array.isArray(estimates) || estimates.length > MAX_EDITS) throw Error("Invalid estimate list.");
  const order = Object.keys(rows);
  const mapped = tableDataset(dataset.title, order.map(key => rows[key]), columns, fields);
  // tableDataset numbers rows by position; keep the original row keys so repairs and records still line up.
  const rename = new Map(order.map((key, index) => [String(index), key]));
  for (const feature of mapped.data.features) feature.id = rename.get(String(feature.id));

  // An estimate must name a candidate that OpenStreetMap returned in this message; its coordinates come from there.
  const located = new Set(mapped.data.features.map(feature => String(feature.id)));
  const offered = new Map((Array.isArray(candidates) ? candidates : []).map(item => [item?.candidate, item]));
  const estimated = [], estimatedRows = new Set();
  for (const estimate of estimates) {
    const row = String(estimate?.row ?? "");
    if (!rows[row]) throw Error(`Row not found: ${row}.`);
    if (located.has(row)) throw Error(`Row ${row} already has a location; no estimate is needed.`);
    if (estimatedRows.has(row)) throw Error(`Row ${row} has two estimates.`);
    const found = offered.get(estimate.candidate);
    if (!found || !Number.isFinite(found.lat) || !Number.isFinite(found.lon))
      throw Error(`Row ${row}: the estimate is not based on a candidate OpenStreetMap returned in this reply.`);
    estimatedRows.add(row);
    estimated.push({ row, lat: found.lat, lon: found.lon, source: ESTIMATE_SOURCE, candidate: found.candidate,
      label: text(found.label).slice(0, 300), query: text(found.query).slice(0, 200), reason: text(estimate.reason).slice(0, 300) });
  }
  const kept = (dataset.metadata.assistantEstimates ?? []).filter(item => !estimatedRows.has(item.row));
  const result = withEstimates({
    ...dataset,
    data: mapped.data,
    records: { ...dataset.records, rows },
    details: { ...dataset.details, titleField: mapped.details.titleField },
    metadata: {
      ...dataset.metadata,
      tableMapping: mapped.metadata.tableMapping,
      assistantRepairs: [...(dataset.metadata.assistantRepairs ?? []), ...repairs],
      assistantEstimates: [...kept, ...estimated],
    },
  });
  // The rule previews travel with the result for the panel and Studio; they are not stored.
  Object.defineProperty(result, "rulePreviews", { value: ruled.previews, enumerable: false });
  return result;
}

export function repairCounts(before, after) {
  const total = Object.keys(before.records.rows).length;
  const estimated = dataset => dataset.metadata?.assistantEstimates?.length ?? 0;
  return { before: reviewTable(before).counts.mapped, after: reviewTable(after).counts.mapped, total,
    estimates: estimated(after) - estimated(before) };
}

const csvCell = value => {
  const cell = text(value);
  return /[",\r\n]/.test(cell) || /^\s|\s$/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
};

// The corrected table as CSV: the original columns in order, then maptory_fixes listing each row's edits, and
// when there are estimates, their coordinates and source in separate columns (the file's own cells stay as they were).
export function repairedCsv(dataset) {
  const fields = dataset.details.fields.map(field => field.field);
  const estimates = new Map((dataset.metadata?.assistantEstimates ?? []).map(item => [item.row, item]));
  const extra = estimates.size ? ["maptory_estimated_lat", "maptory_estimated_lon", "maptory_estimate_source"] : [];
  const notes = new Map();
  for (const repair of dataset.metadata?.assistantRepairs ?? []) {
    const note = `${repair.column}: ${text(repair.before)} → ${repair.after}`;
    notes.set(repair.row, [...(notes.get(repair.row) ?? []), note]);
  }
  const lines = [[...fields, "maptory_fixes", ...extra].map(csvCell).join(",")];
  for (const [key, row] of Object.entries(dataset.records.rows)) {
    const estimate = estimates.get(key);
    const tail = !extra.length ? [] : estimate ? [estimate.lat, estimate.lon, `${estimate.source} ${estimate.candidate}: ${estimate.label}`] : ["", "", ""];
    lines.push([...fields.map(field => row[field]), (notes.get(key) ?? []).join("; "), ...tail].map(csvCell).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
