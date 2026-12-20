import { kmlToGeoJSON } from "./kml.js";
import { prop, validate } from "./dataset.js";
import { googlePin } from "./google-maps.js";
import { newId } from "./id.js";

function csv(text) {
  const rows = [];
  let row = [], cell = "", state = "plain";
  const finishCell = () => {
    row.push(cell);
    cell = "";
    state = "plain";
  };
  const finishRow = () => {
    if (row.length || cell || state === "closed") {
      finishCell();
      rows.push(row);
      row = [];
    }
  };

  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (state === "quoted") {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') state = "closed";
      else cell += char;
    } else if (char === ",") {
      finishCell();
    } else if (char === "\n" || char === "\r") {
      finishRow();
      if (char === "\r" && text[i + 1] === "\n") i++;
    } else if (char === '"' && state === "plain" && !cell) {
      state = "quoted";
    } else if (char === '"' || state === "closed") {
      throw Error("Invalid quoting in the CSV.");
    } else {
      cell += char;
    }
  }
  if (state === "quoted") throw Error("Unclosed quote in the CSV.");
  finishRow();
  const fields = rows.shift();
  if (!fields?.length || fields.some(field => !field.trim()))
    throw Error("The CSV header row is missing.");
  if (new Set(fields).size !== fields.length)
    throw Error("The CSV has duplicate column names.");
  return {
    fields,
    rows: rows.map(values => {
      if (values.length !== fields.length) throw Error("The CSV rows have different numbers of columns.");
      return Object.fromEntries(fields.map((field, index) => [field, values[index]]));
    }),
  };
}

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const blank = value => value == null || (typeof value === "string" && !value.trim());

export function coordinate(value, limit) {
  if (blank(value)) return undefined;
  if (typeof value === "string" && !decimal.test(value.trim())) return NaN;
  if (typeof value !== "string" && typeof value !== "number") return NaN;
  const number = Number(value);
  return Math.abs(number) <= limit ? number : NaN;
}

function locate(row, { lat, lon }) {
  const explicit = [prop(row, lon), prop(row, lat)];
  const [longitude, latitude] = explicit.every(blank) ? googlePin(prop(row, "URL")) : explicit;
  const coordinates = [coordinate(longitude, 180), coordinate(latitude, 90)];
  if (coordinates.some(Number.isNaN)) return { status: "invalid" };
  if (coordinates.includes(undefined)) return { status: "unmapped" };
  return { status: "mapped", coordinates };
}

export function reviewTable(dataset) {
  const mapping = dataset.metadata?.tableMapping;
  if (!mapping || !dataset.records?.rows) return null;
  // Rows placed only by an assistant estimate (maptory:location = estimated) are counted apart from the file's own pins.
  const mapped = new Set(), estimated = new Set();
  for (const feature of dataset.data.features)
    (feature.properties?.["maptory:location"] === "estimated" ? estimated : mapped).add(String(feature.id));
  const counts = { mapped: 0, unmapped: 0, invalid: 0 };
  const rows = Object.entries(dataset.records.rows).map(([id, record]) => {
    const status = mapped.has(id) ? "mapped" : estimated.has(id) ? "estimated"
      : locate(record, mapping).status === "invalid" ? "invalid" : "unmapped";
    counts[status] = (counts[status] ?? 0) + 1;
    return { record, status };
  });
  return { counts, rows };
}

export function tableDataset(name, rows, mapping = {}, headers) {
  if (
    !Array.isArray(rows) ||
    !rows.every((r) => r && typeof r === "object" && !Array.isArray(r))
  )
    throw Error("Choose a record array.");
  const fields = headers ?? [...new Set(rows.flatMap(Object.keys))];
  const field = (pattern) => fields.find((f) => pattern.test(f));
  const title =
    mapping.title || field(/^(title|name|ad|isim)$/i) || fields[0] || "name";
  const unambiguous = pattern => {
    const matches = fields.filter(field => pattern.test(field));
    return matches.length === 1 ? matches[0] : "";
  };
  const lat = mapping.lat ?? unambiguous(/^(latitude|lat|enlem)$/i);
  const lon = mapping.lon ?? unambiguous(/^(longitude|lon|lng|boylam)$/i);
  const columns = { title, lat, lon };
  const records = {},
    features = [];
  rows.forEach((row, i) => {
    const { status, coordinates } = locate(row, columns);
    const id = String(i);
    records[id] = row;
    if (status === "mapped")
      features.push({
        id,
        type: "Feature",
        properties: row,
        geometry: { type: "Point", coordinates },
      });
  });
  return validate({
    format: "maptory",
    version: 1,
    id: newId(),
    title: name,
    metadata: { tableMapping: columns },
    data: { type: "FeatureCollection", features },
    records: { rows: records },
    layers: [
      {
        id: "places",
        label: name,
        geometry: "Point",
        style: { color: "#287a71" },
      },
    ],
    filters: [],
    details: {
      titleField: title,
      fields: fields.map((field) => ({ field, label: field })),
    },
  });
}
export function readSource(filename, text) {
  const name = filename.replace(/\.(?:csv|json|geojson|kml)$/i, "");
  if (/\.kml$/i.test(filename)) {
    const { title, collection, unmapped } = kmlToGeoJSON(text);
    const d = validate(collection);
    d.title = title || name;
    if (unmapped.length) d.metadata = { ...d.metadata, unmappedPlacemarks: unmapped };
    return d;
  }
  if (/\.csv$/i.test(filename)) {
    const { rows, fields } = csv(text);
    return tableDataset(name, rows, {}, fields);
  }
  const raw = JSON.parse(text);
  if (raw?.format === "maptory" || raw?.type === "FeatureCollection" ||
      raw?.data?.type === "FeatureCollection") {
    const d = validate(raw);
    if (raw.type === "FeatureCollection") d.title = name;
    return d;
  }
  const arrays = Array.isArray(raw)
    ? [raw]
    : Object.values(raw ?? {}).filter(Array.isArray);
  if (arrays.length !== 1)
    throw Error("No single record array could be found in this JSON.");
  return tableDataset(name, arrays[0]);
}

export { combineSavedLists } from "./saved-lists.js";
