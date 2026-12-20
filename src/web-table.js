// A list of places that web search copied from a page that has no map file (a ranking, a guide). It arrives as
// text columns and rows, never with coordinates: it becomes an ordinary table without locations, attached to the
// assistant, which can then estimate each row's location from OpenStreetMap (geocode_rows). Text from the web is
// untrusted: it is checked here, kept as plain strings and shown as text.
import { tableDataset } from "./table-import.js";

export const MAX_ROWS = 500, MAX_COLUMNS = 12, MAX_CELL = 300;
const COORDINATE = /^(lat|lng|lon|long|latitude|longitude|coordinates?|x|y|geo|location)$/i;
const IMAGE = /^(image|photo|picture|thumbnail|img)s?( url)?$/i;
const webUrl = value => {
  try {
    const url = new URL(String(value));
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch { return null; }
};

// The table as the page may use it, or null when it cannot be used.
export function webTable(item) {
  if (!item || typeof item !== "object") return null;
  const page = webUrl(item.page);
  const columns = Array.isArray(item.columns) ? item.columns.map(column => String(column ?? "").trim().slice(0, 60)) : [];
  if (!page || !columns.length || columns.length > MAX_COLUMNS || columns.some(column => !column) ||
      new Set(columns.map(column => column.toLowerCase())).size !== columns.length) return null;
  // Locations come from OpenStreetMap, not from the model: coordinate columns are dropped.
  const keep = columns.map((column, index) => [column, index]).filter(([column]) => !COORDINATE.test(column));
  if (!keep.length) return null;
  const rows = (Array.isArray(item.rows) ? item.rows : []).slice(0, MAX_ROWS)
    .filter(row => Array.isArray(row) && row.length === columns.length)
    .map(row => keep.map(([column, index]) => {
      const cell = String(row[index] ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_CELL);
      // A picture column holds web addresses only; anything else in it is dropped.
      return IMAGE.test(column) && cell && !webUrl(cell) ? "" : cell;
    }))
    .filter(row => row.some(Boolean));
  if (!rows.length) return null;
  return {
    title: String(item.title ?? "").trim().slice(0, 160) || "Places from the web",
    page,
    license: String(item.license ?? "").trim().slice(0, 80) || "not stated",
    columns: keep.map(([column]) => column),
    rows,
    dropped: columns.length - keep.length,
  };
}

export function webTableDataset(table, today = new Date().toISOString().slice(0, 10)) {
  const records = table.rows.map(row => Object.fromEntries(table.columns.map((column, index) => [column, row[index]])));
  const dataset = tableDataset(table.title, records, {}, table.columns);
  dataset.source = { title: `Copied from the page · ${table.license}`, url: table.page };
  dataset.metadata = { ...dataset.metadata, origin: { page: table.page, license: table.license, copiedByAssistant: true, copied: today } };
  return dataset;
}
