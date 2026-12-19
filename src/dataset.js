import { upgrade } from "./legacy.js";
const record = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const string = (x) => typeof x === "string" && x.trim().length > 0;
const color = (x) => typeof x === "string" && /^#[\da-f]{6}$/i.test(x);
function check(ok, message) {
  if (!ok) throw Error(message);
}
const list = (value, label) => {
  check(Array.isArray(value), "Expected list of " + label);
  return value;
};
const unique = (items, label) =>
  check(new Set(items).size === items.length, "Duplicate " + label);

const position = (p) =>
  Array.isArray(p) &&
  p.length >= 2 &&
  p.every(Number.isFinite) &&
  Math.abs(p[0]) <= 180 &&
  Math.abs(p[1]) <= 90;
const sequence =
  (test, min = 1) =>
  (a) =>
    Array.isArray(a) && a.length >= min && a.every(test);
const line = sequence(position, 2);
const ring = (a) =>
  sequence(position, 4)(a) &&
  a[0].length === a.at(-1).length &&
  a[0].every((v, i) => v === a.at(-1)[i]);
const polygon = sequence(ring);
const coordinates = new Map(
  Object.entries({
    Point: position,
    MultiPoint: sequence(position),
    LineString: line,
    MultiLineString: sequence(line),
    Polygon: polygon,
    MultiPolygon: sequence(polygon),
  }),
);
export const family = (type) => type.replace(/^Multi/, "");
export const values = (v) =>
  (Array.isArray(v) ? v : [v])
    .filter((x) => ["string", "boolean", "number"].includes(typeof x))
    .map(String);
export const prop = (object, key) =>
  Object.hasOwn(object, key) ? object[key] : undefined;

function fields(items) {
  for (const f of list(items, "fields"))
    check(
      string(f?.field) && string(f.label),
      "Each field needs a name and label",
    );
}
export function validateLayer(layer) {
  check(
    string(layer?.id) &&
      string(layer.label) &&
      ["Point", "LineString", "Polygon"].includes(layer.geometry),
    "Invalid layer",
  );
  if (layer.where)
    check(
      string(layer.where.field) && sequence(string)(layer.where.values) &&
        (layer.where.not === undefined || typeof layer.where.not === "boolean"),
      "Invalid layer predicate",
    );
  const s = layer.style;
  check(record(s) && color(s.color), "Layer needs a six-digit hex color");
  if (s.marker !== undefined) check(s.marker === "ring", "Invalid marker");
  if (s.colorField !== undefined)
    check(string(s.colorField), "Invalid color field");
  if (s.colors !== undefined)
    check(
      record(s.colors) && Object.values(s.colors).every(color),
      "Invalid color mapping",
    );
  if (s.size !== undefined)
    check(
      Number.isFinite(s.size) && s.size > 0 && s.size <= 64,
      "Invalid symbol size",
    );
  if (s.zoomSizes !== undefined) {
    check(
      sequence(
        (pair) =>
          Array.isArray(pair) &&
          pair.length === 2 &&
          Number.isFinite(pair[0]) &&
          pair[0] >= 0 &&
          pair[0] <= 24 &&
          Number.isFinite(pair[1]) &&
          pair[1] > 0 &&
          pair[1] <= 64,
        2,
      )(s.zoomSizes) && s.zoomSizes.every(([z], i, a) => !i || z > a[i - 1][0]),
      "Invalid zoom sizes",
    );
  }
  if (s.opacity !== undefined)
    check(
      Number.isFinite(s.opacity) && s.opacity >= 0 && s.opacity <= 1,
      "Invalid opacity",
    );
  if (s.dash !== undefined)
    check(
      layer.geometry === "LineString" &&
        sequence((n) => Number.isFinite(n) && n > 0)(s.dash),
      "Invalid dash pattern",
    );
  if (layer.visible !== undefined)
    check(typeof layer.visible === "boolean", "Invalid layer visibility");
}
export function fromGeoJSON(data) {
  const present = [
    ...new Set(
      list(data.features, "features").map((f) =>
        family(String(f?.geometry?.type)),
      ),
    ),
  ];
  const propertyValues = new Map();
  for (const f of data.features) {
    for (const [field, value] of Object.entries(f?.properties ?? {})) {
      if (!propertyValues.has(field)) propertyValues.set(field, new Set());
      const set = propertyValues.get(field);
      if (set.size <= 30) for (const v of values(value)) set.add(v);
    }
  }
  const fields = [...propertyValues.keys()].map((field) => ({
    field,
    label: field,
  }));
  const filters = fields
    .filter(({ field }) => {
      const count = propertyValues.get(field).size;
      return (
        count > 1 &&
        count <= 30 &&
        !["id", "name", "title", "description", "colour", "color"].includes(
          field,
        )
      );
    })
    .slice(0, 8);
  return {
    format: "maptory",
    version: 1,
    id: "imported",
    title: "Imported map",
    data,
    layers: present.map((geometry) => ({
      id: geometry,
      label: geometry,
      geometry,
      style: { color: "#397bb2" },
    })),
    filters,
    details: {
      titleField: propertyValues.has("name") ? "name" : "title",
      fields,
    },
  };
}
// Workspaces saved before the English interface marked assistant estimates as "maptory:konum": "tahmini".
const LEGACY_ESTIMATE = ["maptory:konum", "tahmini"];
function legacyEstimate(properties) {
  if (properties[LEGACY_ESTIMATE[0]] !== LEGACY_ESTIMATE[1]) return properties;
  const { [LEGACY_ESTIMATE[0]]: _, ...rest } = properties;
  return { ...rest, "maptory:location": "estimated" };
}
const legacyWhere = (where) =>
  where?.field === LEGACY_ESTIMATE[0] && Array.isArray(where.values) && where.values.includes(LEGACY_ESTIMATE[1])
    ? { ...where, field: "maptory:location", values: ["estimated"] }
    : where;
export function validate(input) {
  const d =
    input?.type === "FeatureCollection"
      ? fromGeoJSON(input)
      : input?.version === 1 &&
          input.format === undefined &&
          input.data?.type === "FeatureCollection"
        ? upgrade(input)
        : input;
  check(
    d?.format === "maptory" && d.version === 1,
    "Expected a version 1 .maptory.json dataset",
  );
  check(string(d.id) && string(d.title), "Dataset needs an id and title");
  check(
    d.data?.type === "FeatureCollection",
    "Expected a GeoJSON FeatureCollection",
  );
  const features = list(d.data.features, "features").map((f, i) => {
    check(
      f?.type === "Feature" &&
        coordinates.get(f.geometry?.type)?.(f.geometry.coordinates),
      "Invalid geometry for feature " + (i + 1),
    );
    check(
      f.properties == null || record(f.properties),
      "Invalid feature properties",
    );
    check(
      f.id === undefined || string(f.id) || Number.isFinite(f.id),
      "Invalid feature id",
    );
    return { ...f, id: f.id ?? i, properties: legacyEstimate(f.properties ?? {}) };
  });
  unique(
    features.map((f) => String(f.id)),
    "feature id",
  );
  list(d.layers, "layers").forEach(validateLayer);
  unique(
    d.layers.map((l) => l.id),
    "layer id",
  );
  fields(d.filters);
  unique(
    d.filters.map((f) => f.field),
    "filter field",
  );
  for (const f of d.filters)
    if (f.options) {
      check(
        list(f.options, "options").every(
          (o) => string(o?.value) && string(o.label),
        ),
        "Invalid filter options",
      );
      unique(
        f.options.map((o) => o.value),
        "filter option",
      );
    }
  check(string(d.details?.titleField), "Invalid detail title");
  fields(d.details.fields);
  if (d.details.visibleFields !== undefined) {
    const visibleFields = list(d.details.visibleFields, "visible detail fields");
    const available = new Set(d.details.fields.map(field => field.field));
    check(visibleFields.every(field => available.has(field)), "Unknown visible detail field");
    unique(visibleFields, "visible detail field");
  }
  check(record(d.records ?? {}), "Invalid records");
  for (const [table, rows] of Object.entries(d.records ?? {})) {
    check(
      record(rows) && Object.values(rows).every(record),
      "Invalid record table " + table,
    );
  }
  for (const join of list(d.details.related ?? [], "relationships")) {
    check(
      string(join?.field) &&
        string(join.table) &&
        string(join.label) &&
        string(join.titleField),
      "Invalid relationship",
    );
    fields(join.fields);
    const rows = prop(d.records ?? {}, join.table);
    check(
      rows &&
        features.every((f) =>
          values(prop(f.properties, join.field)).every((k) =>
            Object.hasOwn(rows, k),
          ),
        ),
      "Unresolved relationship in " + join.table,
    );
  }
  for (const entry of list(d.legend ?? [], "legend items")) {
    check(
      string(entry?.label) &&
        color(entry.color) &&
        ["dot", "line", "dash", "area", "dotted"].includes(entry.symbol),
      "Invalid legend item",
    );
  }
  if (d.source)
    check(
      string(d.source.title) && /^https?:\/\//i.test(d.source.url),
      "Invalid source attribution",
    );
  const layers = d.layers.map((l) => (l.where ? { ...l, where: legacyWhere(l.where) } : l));
  return { ...d, layers, data: { ...d.data, features } };
}
