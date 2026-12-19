// Writes tests/fixtures/sample-rail.maptory.json: a fictional rail network used as the test suite's starting map.
// Every name, route and coordinate offset is generated from a fixed seed; only the approximate city centres are real.
//
//   node tools/make-test-fixture.mjs
import { writeFile } from "node:fs/promises";

let seed = 20261219;
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = list => list[Math.floor(random() * list.length)];
const shuffle = list => {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
};
const round = value => Number(value.toFixed(5));

// Feature counts per city (the last is the intercity network) and approximate city centres.
const CITIES = {
  "İstanbul": [569, 28.98, 41.04], "Ankara": [163, 32.85, 39.93], "İzmir": [155, 27.14, 38.42], "Kayseri": [131, 35.49, 38.72],
  "Konya": [107, 32.49, 37.87], "Bursa": [88, 29.06, 40.19], "Eskişehir": [77, 30.52, 39.78], "Gaziantep": [67, 37.38, 37.07],
  "Kocaeli": [66, 29.92, 40.77], "Antalya": [62, 30.71, 36.9], "Samsun": [60, 36.33, 41.29], "Sakarya": [28, 30.4, 40.76],
  "Adana": [24, 35.32, 37.0], "Trabzon": [19, 39.72, 41.0], "Aydın": [9, 27.84, 37.85], "Mersin": [3, 34.64, 36.8],
  "Unspecified": [1, 33.5, 39.5],
};
const INTERCITY = 162;
const STATUSES = { "In service": 1122, "Under construction": 290, "Planned": 277, "Feasibility study": 66,
  "Temporarily closed": 16, "Suspended": 10, "Partly in service": 9, "Unspecified": 1 };
const URBAN_MODES = { "Tram": 754, "Metro": 588, "Unspecified": 140, "Commuter rail": 127, "Funicular": 20 };
const PATTERN = { "In service": "line", "Partly in service": "line", "Temporarily closed": "line", "Under construction": "dash",
  "Suspended": "dash", "Planned": "dotted", "Feasibility study": "dotted", "Unspecified": "dotted" };
const COLOURS = ["#1f77b4", "#2ca02c", "#d62728", "#9467bd", "#8c564b", "#e377c2", "#17becf", "#bcbd22", "#ff7f0e", "#3b5b92"];
const SPEEDS = [["250 km/h", "#e74c3c"], ["200 km/h", "#e67e22"], ["160 km/h or less", "#2980b9"]];
const FIRST = ["Cedar", "Tulip", "Rose", "Star", "Harbour", "Poplar", "Heather", "Laurel", "Maple", "Island", "Spring", "North", "South", "Fountain", "Oak",
  "Juniper", "Willow", "Birch", "Olive", "Quince", "Almond", "Apple", "Linden", "Magnolia", "Daisy", "Iris", "Hyacinth", "Violet"];
const LAST = ["Square", "Park", "Bridge", "Market", "Campus", "Works", "Port", "Terminal", "Quarter", "Boulevard", "Hill", "Valley", "Grove", "Shore"];

const bag = counts => shuffle(Object.entries(counts).flatMap(([value, count]) => Array(count).fill(value)));
const statuses = bag(STATUSES), modes = bag(URBAN_MODES);
const features = [], routes = {};
const usedNames = new Set();
const stationName = () => {
  const base = `${pick(FIRST)} ${pick(LAST)}`;
  let name = base;
  for (let n = 2; usedNames.has(name); n++) name = `${base} ${n}`;
  usedNames.add(name);
  return name;
};

function addRoute(city, ref, colour, size, center, mode) {
  routes[ref] = { title: `${ref} · ${city === "Intercity" ? "Sample high-speed line" : city + " sample line"}`, status: "Sample record",
    operator: "Sample Transit Co.", length: `${(5 + random() * 40).toFixed(1)} km`, summary: "A fictional line generated for tests." };
  const items = [];
  let [x, y] = [center[0] + (random() - 0.5) * 0.2, center[1] + (random() - 0.5) * 0.2];
  const heading = random() * Math.PI * 2;
  const path = [];
  for (let i = 0; i < Math.max(size, 2); i++) {
    path.push([round(x), round(y)]);
    x += Math.cos(heading + (random() - 0.5)) * 0.012;
    y += Math.sin(heading + (random() - 0.5)) * 0.012;
  }
  return { ref, colour, path, items, mode };
}

let routeNumber = 0;
for (const [city, [count, lon, lat]] of Object.entries(CITIES)) {
  // About one line feature per ten records, the rest are stations along the city's routes.
  const lineCount = Math.max(1, Math.round(count / 11));
  const prefix = city === "İstanbul" ? "M" : city.slice(0, 1).toUpperCase();
  const lines = [];
  for (let i = 0; i < Math.max(1, Math.ceil(lineCount / 2)); i++) {
    const ref = city === "İstanbul" ? `M${i + 1}` : `${prefix}${++routeNumber}`;
    lines.push(addRoute(city, ref, COLOURS[i % COLOURS.length], Math.ceil((count - lineCount) / Math.ceil(lineCount / 2)) + 1, [lon, lat]));
  }
  for (let i = 0; i < count; i++) {
    const status = statuses.pop(), mode = modes.pop(), route = lines[i % lines.length];
    const common = { routeRefs: [route.ref], modes: [mode], cities: [city], statuses: [status], stroke: route.colour, pattern: PATTERN[status] };
    if (i < lineCount) {
      const name = `${route.ref} · ${pick(FIRST)} – ${pick(FIRST)}`;
      const multi = i % 8 === 7;
      const coordinates = multi ? [route.path.slice(0, 3), route.path.slice(2)] : route.path;
      features.push({ type: "Feature", id: `line-${city}-${i}`, geometry: { type: multi ? "MultiLineString" : "LineString", coordinates },
        properties: { ref: route.ref, name, label: name, colour: route.colour, operator: "Sample Transit Co.", from: pick(FIRST), to: pick(FIRST), ...common } });
    } else {
      const point = route.path[i % route.path.length];
      const name = city === "İstanbul" && i === 120 ? "Central Interchange" : city === "İstanbul" && i % 97 === 3 ? `Eastbank ${pick(LAST)}` : stationName();
      features.push({ type: "Feature", id: `stop-${city}-${i}`, geometry: { type: "Point", coordinates: [round(point[0] + (random() - 0.5) * 0.004), round(point[1] + (random() - 0.5) * 0.004)] },
        properties: { ref: route.ref, name, label: name, ...common } });
    }
  }
}
// Intercity high-speed lines.
const intercity = Object.entries(CITIES).filter(([city]) => city !== "Unspecified").map(([, [, lon, lat]]) => [lon, lat]);
for (let i = 0; i < INTERCITY; i++) {
  const [speed, colour] = SPEEDS[i % SPEEDS.length], ref = `YHT${(i % 12) + 1}`;
  routes[ref] ??= { title: `${ref} · Sample high-speed line`, status: "Sample record", operator: "Sample Railways", length: `${(150 + random() * 400).toFixed(0)} km`, summary: "A fictional line generated for tests." };
  const status = statuses.pop(), from = intercity[i % intercity.length], to = intercity[(i * 5 + 3) % intercity.length];
  const common = { routeRefs: [ref], modes: ["High-speed rail"], cities: ["Intercity"], statuses: [status], speed, stroke: colour, pattern: PATTERN[status] };
  if (i < 12) {
    const name = `${ref} · Intercity`;
    features.push({ type: "Feature", id: `yht-${i}`, geometry: { type: "LineString", coordinates: [from, to].map(p => p.map(round)) },
      properties: { ref, name, label: name, colour, operator: "Sample Railways", highspeed: "yes", ...common } });
  } else {
    const t = random(), name = `${stationName()} Station`;
    features.push({ type: "Feature", id: `yht-stop-${i}`, geometry: { type: "Point", coordinates: [round(from[0] + (to[0] - from[0]) * t), round(from[1] + (to[1] - from[1]) * t)] },
      properties: { ref, name, label: name, ...common } });
  }
}

const style = { color: "#616477", colorField: "stroke", zoomSizes: [[4, 1.6], [9, 3], [15, 5]] };
const dataset = {
  format: "maptory", version: 1, id: "sample-rail", title: "Sample rail systems",
  metadata: { synthetic: true, provenance: "Generated by tools/make-test-fixture.mjs. Records are fictional; only approximate city centres are real." },
  data: { type: "FeatureCollection", features },
  layers: [
    { id: "line", label: "Other line sections", geometry: "LineString", where: { field: "pattern", values: ["line"] }, style },
    { id: "dash", label: "Construction / suspended", geometry: "LineString", where: { field: "pattern", values: ["dash"] }, style: { ...style, dash: [3, 2] } },
    { id: "dotted", label: "Planned / feasibility", geometry: "LineString", where: { field: "pattern", values: ["dotted"] }, style: { ...style, dash: [1, 2] } },
    { id: "stops", label: "Stations", geometry: "Point", style: { color: "#616477", colorField: "stroke", zoomSizes: [[4, 1.1], [9, 2.6], [15, 5]] } },
  ],
  legend: [
    { symbol: "line", label: "Other line sections", color: "#616477" }, { symbol: "dash", label: "Construction / suspended", color: "#616477" },
    { symbol: "dotted", label: "Planned / feasibility", color: "#616477" }, { symbol: "dot", label: "Station", color: "#616477" },
    ...SPEEDS.map(([speed, color]) => ({ symbol: "line", label: `High-speed rail · ${speed}`, color })),
  ],
  filters: [{ field: "cities", label: "City" }, { field: "statuses", label: "Project status" }, { field: "modes", label: "Mode" }, { field: "routeRefs", label: "Line" }],
  details: {
    titleField: "label",
    fields: [{ field: "cities", label: "City" }, { field: "statuses", label: "Status" }, { field: "from", label: "From" }, { field: "to", label: "To" }, { field: "speed", label: "Speed class" }],
    related: [{ field: "routeRefs", table: "routes", label: "Line details", titleField: "title",
      fields: [{ field: "status", label: "Status" }, { field: "operator", label: "Operator" }, { field: "length", label: "Length" }, { field: "summary", label: "Project scope" }] }],
  },
  records: { routes },
};
const body = JSON.stringify(dataset) + "\n";
await writeFile(new URL("../tests/fixtures/sample-rail.maptory.json", import.meta.url), body);
console.log(`${features.length} features, ${Object.keys(routes).length} routes, ${(body.length / 1024).toFixed(0)} KB`);
