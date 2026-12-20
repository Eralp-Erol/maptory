// KML (Google Earth, Google My Maps and many map sites) to a GeoJSON FeatureCollection. Each placemark becomes a
// feature with its name, its description as plain text (and its first picture as `image`), the folders it sits
// in and its ExtendedData fields.
// Points, lines, polygons (with holes), MultiGeometry and gx:Track are read; altitude is dropped. A placemark
// without a readable location is kept in metadata.unmappedPlacemarks, never placed somewhere made up.
import { child, decodeEntities, elements, parseXml, textOf } from "./xml.js";

// Description HTML is shown as text: tags go, line breaks stay.
export function plainText(html) {
  return decodeEntities(String(html)
    .replace(/<\s*(br|\/p|\/div|\/li|\/tr)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, ""))
    .replace(/[ \t\f\v\r]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// The first picture in a description, kept as an http(s) address for the place card; never anything else.
export function firstImage(html) {
  const match = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(String(html));
  if (!match) return null;
  try {
    const url = new URL(decodeEntities(match[1] ?? match[2] ?? match[3]).trim());
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

function positions(node) {
  const text = textOf(child(node, "coordinates")).trim();
  if (!text) return null;
  const list = text.split(/\s+/).map(tuple => tuple.split(",").map(Number));
  if (!list.every(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90))
    return null;
  return list.map(([lon, lat]) => [lon, lat]);
}
function ring(node) {
  const linear = node && child(node, "LinearRing");
  const coords = linear && positions(linear);
  if (!coords || coords.length < 3) return null;
  const [first, last] = [coords[0], coords.at(-1)];
  return first[0] === last[0] && first[1] === last[1] ? coords : [...coords, first];
}
// The geometries in a placemark, as simple GeoJSON geometries.
function geometries(node) {
  const out = [];
  for (const item of elements(node)) {
    if (item.name === "Point") {
      const coords = positions(item);
      if (coords?.length === 1) out.push({ type: "Point", coordinates: coords[0] });
    } else if (item.name === "LineString") {
      const coords = positions(item);
      if (coords?.length >= 2) out.push({ type: "LineString", coordinates: coords });
    } else if (item.name === "Polygon") {
      const outer = ring(child(item, "outerBoundaryIs"));
      if (outer) out.push({ type: "Polygon", coordinates: [outer, ...elements(item, "innerBoundaryIs").map(ring).filter(Boolean)] });
    } else if (item.name === "Track") {
      const coords = elements(item, "coord").map(c => textOf(c).trim().split(/\s+/).map(Number))
        .filter(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90)
        .map(([lon, lat]) => [lon, lat]);
      if (coords.length >= 2) out.push({ type: "LineString", coordinates: coords });
    } else if (item.name === "MultiGeometry" || item.name === "MultiTrack") out.push(...geometries(item));
  }
  return out;
}
// Several parts of one kind become one Multi geometry; parts of different kinds become one feature each.
function combine(parts) {
  const kinds = new Map();
  for (const part of parts) {
    if (!kinds.has(part.type)) kinds.set(part.type, []);
    kinds.get(part.type).push(part.coordinates);
  }
  return [...kinds].map(([type, coords]) => coords.length === 1 ? { type, coordinates: coords[0] } : { type: "Multi" + type, coordinates: coords });
}

function extended(placemark) {
  const data = child(placemark, "ExtendedData");
  const fields = {};
  if (!data) return fields;
  for (const item of elements(data, "Data")) {
    const name = item.attrs.name?.trim();
    if (name) fields[name] = textOf(child(item, "value")).trim();
  }
  for (const schema of elements(data, "SchemaData"))
    for (const item of elements(schema, "SimpleData")) {
      const name = item.attrs.name?.trim();
      if (name) fields[name] = textOf(item).trim();
    }
  return fields;
}

const RESERVED = new Set(["name", "description", "folder"]);
export function kmlToGeoJSON(text) {
  const root = parseXml(text);
  if (root.name !== "kml") throw Error("This is not a KML file.");
  const features = [], unmapped = [];
  const used = new Set();
  let title = "", count = 0;
  const walk = (node, folders) => {
    for (const item of elements(node)) {
      if (item.name === "Document" || item.name === "Folder") {
        const name = textOf(child(item, "name")).trim();
        if (item.name === "Document" && !title && name) title = name;
        walk(item, item.name === "Folder" && name ? [...folders, name] : folders);
      } else if (item.name === "Placemark") {
        count++;
        const properties = {};
        const name = textOf(child(item, "name")).trim();
        if (name) properties.name = name;
        const html = textOf(child(item, "description"));
        const description = plainText(html);
        if (description) properties.description = description;
        if (folders.length) properties.folder = folders.join(" / ");
        for (const [field, value] of Object.entries(extended(item)))
          properties[RESERVED.has(field) ? "data " + field : field] = value;
        const image = firstImage(html);
        if (image && properties.image === undefined) properties.image = image;
        let id = item.attrs.id?.trim() || "placemark-" + count;
        while (used.has(id)) id += "-" + count;
        used.add(id);
        const parts = combine(geometries(item));
        if (!parts.length) unmapped.push({ id, ...properties });
        parts.forEach((geometry, index) => features.push({ type: "Feature", id: index ? `${id}-${index + 1}` : id, geometry, properties: { ...properties } }));
      }
    }
  };
  walk(root, []);
  if (!features.length) throw Error(count ? "None of the places in this KML file has a readable location." : "This KML file has no places.");
  return { title, collection: { type: "FeatureCollection", features }, unmapped };
}
