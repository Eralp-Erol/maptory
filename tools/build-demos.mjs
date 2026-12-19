// Builds the bundled demo workspaces in public/demos from open data downloaded beforehand.
//
//   node tools/build-demos.mjs <download-folder>
//
// The folder holds:
//   ne_110m_admin_0_countries.geojson, ne_110m_populated_places_simple.geojson
//     Natural Earth 1:110m, public domain: https://github.com/nvkelso/natural-earth-vector/tree/master/geojson
//   nyc-routes.json    Overpass: rel["route"="subway"]["network"="NYC Subway"]; out geom;
//   nyc-stations.json  Overpass: node["railway"="station"]["station"="subway"](40.49,-74.27,40.92,-73.68); out;
//   berlin-vegan.json  Overpass: nwr["amenity"~"^(restaurant|cafe|fast_food|ice_cream)$"]["diet:vegan"~"^(only|yes)$"] in Berlin; out center tags;
//   tokyo-ramen.json   Overpass: nwr["amenity"~"^(restaurant|fast_food)$"]["cuisine"~"ramen"](35.55,139.55,35.82,139.92); out center tags;
// The OpenStreetMap extracts are © OpenStreetMap contributors, ODbL 1.0. The output is written as text; nothing in the
// input is executed.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const dir = process.argv[2];
if (!dir) throw Error("usage: node tools/build-demos.mjs <download-folder>");
const read = async name => JSON.parse(await readFile(join(dir, name), "utf8"));
const out = new URL("../public/demos/", import.meta.url);
const retrieved = process.env.MAPTORY_RETRIEVED || new Date().toISOString().slice(0, 10);

const round = (value, digits) => Array.isArray(value) ? value.map(item => round(item, digits)) : Number(value.toFixed(digits));
const text = (value, max = 200) => typeof value === "string" ? value.trim().slice(0, max) : undefined;
const webUrl = value => {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : undefined;
  } catch { return undefined; }
};
const clean = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null && value !== ""));

const NATURAL_EARTH = {
  source: { title: "Natural Earth · public domain", url: "https://www.naturalearthdata.com/about/terms-of-use/" },
  metadata: { license: "Public domain", publisher: "Natural Earth", retrieved, scale: "1:110m" },
};
const OSM = {
  source: { title: "© OpenStreetMap contributors · ODbL", url: "https://www.openstreetmap.org/copyright" },
  metadata: { license: "ODbL-1.0", publisher: "OpenStreetMap contributors", retrieved },
};
const dataset = (id, title, extra) => ({ format: "maptory", version: 1, id, title, ...extra });
const workspace = sources => ({ format: "maptory-workspace", version: 1, revision: 0, groups: [], sources: sources.map(item => ({ id: item.id, dataset: item })) });

// Countries
const CONTINENTS = {
  Africa: ["Africa", "#c9843b"], Antarctica: ["Antarctica", "#8fa3ad"], Asia: ["Asia", "#c4574a"], Europe: ["Europe", "#4f7cac"],
  "North America": ["North America", "#5c9a6e"], "South America": ["South America", "#8a6bb0"], Oceania: ["Oceania", "#2f9a9a"],
  "Seven seas (open ocean)": ["Open ocean", "#7f8c8d"],
};
const INCOME = {
  "1. High income: OECD": "High income (OECD)", "2. High income: nonOECD": "High income", "3. Upper middle income": "Upper middle income",
  "4. Lower middle income": "Lower middle income", "5. Low income": "Low income",
};
function countries(raw) {
  const features = raw.features.map(feature => {
    const p = feature.properties;
    return {
      type: "Feature", id: p.ISO_A3 !== "-99" ? p.ISO_A3 : p.ADM0_A3,
      geometry: { type: feature.geometry.type, coordinates: round(feature.geometry.coordinates, 3) },
      properties: clean({ name: p.NAME, formal_name: p.FORMAL_EN, continent: p.CONTINENT, subregion: p.SUBREGION, population: p.POP_EST, gdp_musd: p.GDP_MD, income: p.INCOME_GRP }),
    };
  });
  return dataset("world-countries", "World countries", {
    ...NATURAL_EARTH, metadata: { ...NATURAL_EARTH.metadata, layer: "Admin 0 – Countries" },
    data: { type: "FeatureCollection", features },
    layers: [{ id: "countries", label: "Countries", geometry: "Polygon",
      style: { color: "#7f8c8d", colorField: "continent", colors: Object.fromEntries(Object.entries(CONTINENTS).map(([key, [, color]]) => [key, color])), opacity: 0.42 } }],
    legend: Object.entries(CONTINENTS).filter(([key]) => features.some(f => f.properties.continent === key)).map(([, [label, color]]) => ({ label, color, symbol: "area" })),
    filters: [
      { field: "continent", label: "Continent", options: Object.entries(CONTINENTS).filter(([key]) => features.some(f => f.properties.continent === key)).map(([value, [label]]) => ({ value, label })) },
      { field: "income", label: "Income group", options: Object.entries(INCOME).map(([value, label]) => ({ value, label })) },
    ],
    details: { titleField: "name", fields: [
      { field: "formal_name", label: "Official name" }, { field: "subregion", label: "Subregion" }, { field: "population", label: "Population (estimate)" },
      { field: "gdp_musd", label: "GDP (million USD)" }, { field: "income", label: "Income group" },
    ] },
  });
}

// Cities
const sizeClass = population => population >= 10e6 ? "10 million or more" : population >= 5e6 ? "5–10 million" : population >= 1e6 ? "1–5 million" : "Under 1 million";
function cities(raw) {
  const features = raw.features.map((feature, index) => {
    const p = feature.properties;
    const capital = /^Admin-0 capital/.test(p.featurecla);
    return {
      type: "Feature", id: "city-" + index,
      geometry: { type: "Point", coordinates: round(feature.geometry.coordinates, 4) },
      properties: clean({ name: p.name, country: p.adm0name, population: p.pop_max, kind: capital ? "Capital" : "City", size: sizeClass(p.pop_max) }),
    };
  });
  return dataset("world-cities", "Major cities of the world", {
    ...NATURAL_EARTH, metadata: { ...NATURAL_EARTH.metadata, layer: "Populated places (simple)" },
    data: { type: "FeatureCollection", features },
    layers: [
      { id: "cities", label: "Cities", geometry: "Point", style: { color: "#33768e", size: 4 }, where: { field: "kind", values: ["City"] } },
      { id: "capitals", label: "Capitals", geometry: "Point", style: { color: "#c2187a", size: 6 }, where: { field: "kind", values: ["Capital"] } },
    ],
    filters: [
      { field: "kind", label: "Type" },
      { field: "size", label: "Population", options: ["10 million or more", "5–10 million", "1–5 million", "Under 1 million"].map(value => ({ value, label: value })) },
      { field: "country", label: "Country" },
    ],
    details: { titleField: "name", fields: [{ field: "country", label: "Country" }, { field: "population", label: "Population (highest estimate)" }, { field: "kind", label: "Type" }] },
  });
}

// A subway network: one line feature per route ref (the longest of its relations) and stations matched to the lines
// whose stops lie within 250 m.
const naturalRef = (a, b) => a.localeCompare(b, "en", { numeric: true });
const metres = (a, b) => {
  const x = (b.lon - a.lon) * Math.cos((a.lat + b.lat) / 2 * Math.PI / 180), y = b.lat - a.lat;
  return Math.hypot(x, y) * 111320;
};
function metro(routes, stations, { id, title, area }) {
  const relations = routes.elements.filter(item => item.type === "relation" && item.tags?.ref && !/X$|^<.*>$/.test(item.tags.ref));
  const best = new Map();
  for (const relation of relations) {
    const ways = relation.members.filter(member => member.type === "way" && !member.role && member.geometry?.length > 1);
    if (!best.has(relation.tags.ref) || ways.length > best.get(relation.tags.ref).ways.length) best.set(relation.tags.ref, { relation, ways });
  }
  const refs = [...best.keys()].filter(ref => best.get(ref).ways.length).sort(naturalRef);
  const stops = relations.flatMap(relation => relation.members
    .filter(member => member.type === "node" && /^stop/.test(member.role) && member.lat)
    .map(member => ({ ref: relation.tags.ref, lat: member.lat, lon: member.lon })));
  const lineFeatures = refs.map(ref => {
    const { relation, ways } = best.get(ref);
    return {
      type: "Feature", id: "line-" + ref,
      geometry: { type: "MultiLineString", coordinates: ways.map(way => way.geometry.map(point => round([point.lon, point.lat], 5))) },
      properties: clean({ name: text(relation.tags.name) || "Line " + ref, lines: [ref], colour: /^#[0-9a-f]{6}$/i.test(relation.tags.colour ?? "") ? relation.tags.colour.toLowerCase() : "#555555",
        from: text(relation.tags.from), to: text(relation.tags.to), operator: text(relation.tags.operator) }),
    };
  });
  const seen = new Set();
  const stationFeatures = stations.elements.filter(node => node.lat && node.tags?.name).flatMap(node => {
    const lines = refs.filter(ref => stops.some(stop => stop.ref === ref && metres(stop, node) < 250));
    const key = node.tags.name + "|" + lines.join(",");
    if (!lines.length || seen.has(key)) return [];
    seen.add(key);
    return [{ type: "Feature", id: "station-" + node.id, geometry: { type: "Point", coordinates: round([node.lon, node.lat], 5) },
      properties: clean({ name: text(node.tags.name), lines, wheelchair: { yes: "Yes", limited: "Partly", no: "No" }[node.tags.wheelchair] }) }];
  });
  return dataset(id, title, {
    ...OSM, metadata: { ...OSM.metadata, area },
    data: { type: "FeatureCollection", features: [...lineFeatures, ...stationFeatures] },
    layers: [
      { id: "lines", label: "Subway lines", geometry: "LineString", style: { color: "#555555", colorField: "colour", size: 3.5 } },
      { id: "stations", label: "Stations", geometry: "Point", style: { color: "#2b2b2b", size: 3.5, zoomSizes: [[10, 2], [13, 4], [16, 7]] } },
    ],
    filters: [{ field: "lines", label: "Line", options: refs.map(ref => ({ value: ref, label: "Line " + ref })) }],
    details: { titleField: "name", fields: [{ field: "lines", label: "Lines" }, { field: "from", label: "From" }, { field: "to", label: "To" }, { field: "wheelchair", label: "Wheelchair access" }] },
  });
}

// Places to eat from OpenStreetMap, as points.
const TYPES = { restaurant: "Restaurant", cafe: "Café", fast_food: "Fast food", ice_cream: "Ice cream" };
const VEGAN = { only: "Fully vegan", yes: "Vegan options" };
function vegan(raw, { id, title, area }) {
  const features = raw.elements.flatMap(element => {
    const t = element.tags ?? {}, point = element.type === "node" ? element : element.center;
    if (!point?.lat || !t.name || !TYPES[t.amenity] || !VEGAN[t["diet:vegan"]]) return [];
    const address = [t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" ");
    return [{ type: "Feature", id: element.type + "-" + element.id, geometry: { type: "Point", coordinates: round([point.lon, point.lat], 5) },
      properties: clean({ name: text(t.name), type: TYPES[t.amenity], vegan: VEGAN[t["diet:vegan"]],
        cuisine: t.cuisine ? t.cuisine.split(";").map(item => item.trim().replace(/_/g, " ")).filter(Boolean).slice(0, 5) : undefined,
        address: text(address), opening_hours: text(t.opening_hours), website: webUrl(t.website) }) }];
  });
  return dataset(id, title, {
    ...OSM, metadata: { ...OSM.metadata, area },
    data: { type: "FeatureCollection", features },
    layers: [
      { id: "options", label: "Vegan options", geometry: "Point", style: { color: "#8fb36b", size: 4 }, where: { field: "vegan", values: ["Vegan options"] } },
      { id: "only", label: "Fully vegan", geometry: "Point", style: { color: "#2e7d32", size: 6 }, where: { field: "vegan", values: ["Fully vegan"] } },
    ],
    filters: [{ field: "vegan", label: "Vegan" }, { field: "type", label: "Type" }, { field: "cuisine", label: "Cuisine" }],
    details: { titleField: "name", fields: [{ field: "vegan", label: "Vegan" }, { field: "type", label: "Type" }, { field: "cuisine", label: "Cuisine" },
      { field: "address", label: "Address" }, { field: "opening_hours", label: "Opening hours" }, { field: "website", label: "Website" }] },
  });
}

function ramen(raw, { id, title, area }) {
  const features = raw.elements.flatMap(element => {
    const t = element.tags ?? {}, point = element.type === "node" ? element : element.center;
    if (!point?.lat || !t.name || !TYPES[t.amenity]) return [];
    return [{ type: "Feature", id: element.type + "-" + element.id, geometry: { type: "Point", coordinates: round([point.lon, point.lat], 5) },
      properties: clean({ name: text(t.name), name_en: text(t["name:en"]), type: TYPES[t.amenity],
        cuisine: t.cuisine.split(";").map(item => item.trim().replace(/_/g, " ")).filter(Boolean).slice(0, 5),
        vegan: VEGAN[t["diet:vegan"]], opening_hours: text(t.opening_hours), website: webUrl(t.website) }) }];
  });
  return dataset(id, title, {
    ...OSM, metadata: { ...OSM.metadata, area },
    data: { type: "FeatureCollection", features },
    layers: [{ id: "shops", label: "Ramen shops", geometry: "Point", style: { color: "#c0392b", size: 4.5, zoomSizes: [[10, 2.5], [14, 5], [17, 8]] } }],
    filters: [{ field: "type", label: "Type" }, { field: "cuisine", label: "Cuisine" }, { field: "vegan", label: "Vegan" }],
    details: { titleField: "name", fields: [{ field: "name_en", label: "English name" }, { field: "type", label: "Type" }, { field: "cuisine", label: "Cuisine" },
      { field: "vegan", label: "Vegan" }, { field: "opening_hours", label: "Opening hours" }, { field: "website", label: "Website" }] },
  });
}

const [countryData, cityData, nycRoutes, nycStations, berlin, tokyo] = await Promise.all([
  read("ne_110m_admin_0_countries.geojson"), read("ne_110m_populated_places_simple.geojson"),
  read("nyc-routes.json"), read("nyc-stations.json"), read("berlin-vegan.json"), read("tokyo-ramen.json"),
]);
const world = countries(countryData), big = cities(cityData);
const files = {
  "world-countries.maptory.json": workspace([world]),
  "world-cities.maptory.json": workspace([world, big]),
  "nyc-subway.maptory.json": workspace([metro(nycRoutes, nycStations, { id: "nyc-subway", title: "New York City Subway", area: "New York City" })]),
  "berlin-vegan.maptory.json": workspace([vegan(berlin, { id: "berlin-vegan", title: "Vegan places in Berlin", area: "Berlin" })]),
  "tokyo-ramen.maptory.json": workspace([ramen(tokyo, { id: "tokyo-ramen", title: "Ramen shops in Tokyo", area: "Central Tokyo (35.55–35.82 N, 139.55–139.92 E)" })]),
};
for (const [name, value] of Object.entries(files)) {
  const body = JSON.stringify(value) + "\n";
  await writeFile(new URL(name, out), body);
  console.log(name, (body.length / 1024).toFixed(0) + " KB", value.sources.map(source => `${source.id}:${source.dataset.data.features.length}`).join(" "));
}
