import { family, prop, values } from "./dataset.js";

export function options(dataset, filter) {
  if (filter.options) return filter.options;
  const found = new Set(
    dataset.data.features.flatMap((f) =>
      values(prop(f.properties, filter.field)),
    ),
  );
  return [...found]
    .sort((a, b) => a.localeCompare(b))
    .map((value) => ({ value, label: value }));
}
export function belongs(feature, layer) {
  if (family(feature.geometry.type) !== layer.geometry) return false;
  if (!layer.where) return true;
  const matches = values(prop(feature.properties, layer.where.field)).some((v) => layer.where.values.includes(v));
  return layer.where.not ? !matches : matches;
}
export function symbolColor(feature, style) {
  const v = prop(feature.properties, style.colorField);
  return (
    prop(style.colors ?? {}, v) ??
    (/^#[\da-f]{6}$/i.test(String(v)) ? v : style.color)
  );
}
export const fold = (s) =>
  String(s)
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("ı", "i");
// hideEstimates leaves out assistant estimates (maptory:location = estimated), for the source's "Show estimated locations" switch.
export function select(dataset, enabled, facets, search, { hideEstimates = false } = {}) {
  const layers = dataset.layers.filter((l) => enabled.has(l.id));
  const result = [];
  const collections = new Map(layers.map((l) => [l.id, []]));
  const q = fold(search.trim());
  for (const f of dataset.data.features) {
    const estimated = f.properties?.["maptory:location"] === "estimated";
    if (estimated && hideEstimates) continue;
    if (
      ![...facets].every(
        ([key, set]) =>
          values(prop(f.properties, key)).some((v) => set.has(v)),
      )
    )
      continue;
    if (
      q &&
      !Object.values(f.properties)
        .flatMap(values)
        .some((v) => fold(v).includes(q))
    )
      continue;
    const matches = layers.filter((l) => belongs(f, l));
    if (matches.length) result.push(f);
    for (const l of matches)
      collections
        .get(l.id)
        .push({
          type: "Feature",
          geometry: f.geometry,
          properties: { key: String(f.id), color: symbolColor(f, l.style), ...(estimated && { estimated: true }) },
        });
  }
  return { result, collections };
}
export function bounds(features) {
  let west = Infinity,
    south = Infinity,
    east = -Infinity,
    north = -Infinity;
  function walk(c) {
    if (Array.isArray(c[0])) return c.forEach(walk);
    west = Math.min(west, c[0]);
    east = Math.max(east, c[0]);
    south = Math.min(south, c[1]);
    north = Math.max(north, c[1]);
  }
  features.forEach((f) => walk(f.geometry.coordinates));
  return Number.isFinite(west)
    ? [
        [west, south],
        [east, north],
      ]
    : null;
}
