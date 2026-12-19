#!/usr/bin/env node
// AS-07: turns the rough positions of a Google Maps saved-places package into verified estimates, or into no pin.
// Positions decoded from a Google feature id (S2 cell) are not an outside source. Each such place is looked up by
// name in OpenStreetMap, limited to an area around that rough position. It becomes an estimate (ring marker,
// source recorded) only when exactly one OpenStreetMap place carries the same name or street address there.
// Otherwise it gets no pin and is listed with the reason. Places on personal lists are skipped unless asked, so
// family and friends' addresses do not leave the machine. Lookups are cached, so the run can stop and resume.
//
// Usage: node tools/verify-saved-places.mjs <package.json> <output.json> <work-dir> [--limit N] [--include-personal]
// --limit N checks only the first N places (a shortlist); the rest stay without a pin as "not checked".
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createGeocoder } from "./geocode.mjs";
import { validate } from "../src/dataset.js";

export const ROUGH = "Estimated from S2 cell";
export const VERIFIED = "Verified estimate (OpenStreetMap)";
const BOX_KM = 28;

export const fold = text => String(text ?? "").toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "")
  .replace(/ı/g, "i").replace(/ß/g, "ss").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function viewbox([lon, lat], km = BOX_KM) {
  const dLat = km / 111.32, dLon = km / (111.32 * Math.max(0.2, Math.cos(lat * Math.PI / 180)));
  return [lon - dLon, Math.max(-90, lat - dLat), lon + dLon, Math.min(90, lat + dLat)];
}

const distance = (a, b) => {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
};

// The names a candidate answers to: its own name and, for a building, its street address in both orders.
function candidateNames(item) {
  const names = [item.name, ...(item.names ?? [])];
  const { road, house_number: number } = item.address ?? {};
  if (road && number) names.push(`${road} ${number}`, `${number} ${road}`);
  return new Set(names.map(fold).filter(Boolean));
}

// A looser match: one name contains the other as whole words, and the shorter one is specific enough
// ("Bunker Nord" in "Hamburg Bunker Nord"), never a single generic word.
const contains = (a, b) => {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 8 && short.includes(" ") && ` ${long} `.includes(` ${short} `);
};

// Stops, stations and car parks are often named after the place they serve ("Slotsby Castle" bus stop),
// so they never count as a partial match. An exact name still counts (e.g. a market mapped as a square).
const SERVES_A_PLACE = /^(highway\/(bus_stop|platform)|public_transport\/|railway\/|amenity\/(parking|parking_entrance|bus_station|ferry_terminal|taxi))/;

// One decision per place: verified (every name match lies within 250 m of the first), ambiguous or not found.
// Exact names are tried first; the containment match counts only when no exact name matched.
export function decide(names, candidates) {
  const wanted = [...new Set(names.map(fold).filter(Boolean))];
  const exact = candidates.filter(item => [...candidateNames(item)].some(name => wanted.includes(name)));
  const partial = exact.length ? [] : candidates.filter(item => !SERVES_A_PLACE.test(item.kind) &&
    [...candidateNames(item)].some(name => wanted.some(want => contains(want, name))));
  const matches = exact.length ? exact : partial;
  if (!matches.length) return { status: "none", reason: candidates.length ? "no OpenStreetMap place with this name nearby" : "no OpenStreetMap result nearby" };
  const [first] = matches;
  if (matches.some(item => distance(first, item) > 250))
    return { status: "ambiguous", reason: `${matches.length} OpenStreetMap places with this name nearby` };
  const how = exact.length ? "name matches" : `name partly matches "${first.name}"`;
  return { status: "verified", candidate: first, reason: `${how} a single place${matches.length > 1 ? " (mapped more than once)" : ""}` };
}

export function buildPackage(source, results) {
  const out = structuredClone(source);
  const estimates = [], unlocated = {};
  out.data.features = out.data.features.flatMap(feature => {
    const result = results[feature.id];
    if (feature.properties.coordinate_quality !== ROUGH) return [feature];
    const [lon, lat] = feature.geometry.coordinates;
    if (result?.status === "verified") {
      const { candidate } = result;
      estimates.push({ row: feature.id, lat: candidate.lat, lon: candidate.lon, source: "OpenStreetMap Nominatim",
        candidate: candidate.candidate, label: candidate.label, query: candidate.query, reason: result.reason,
        previous: { lat, lon, method: "S2 cell from the Google feature id" } });
      return [{ ...feature, geometry: { type: "Point", coordinates: [candidate.lon, candidate.lat] },
        properties: { ...feature.properties, coordinate_quality: VERIFIED, "maptory:location": "estimated" } }];
    }
    unlocated[feature.id] = { ...feature.properties, location_status: result?.status ?? "not checked",
      location_reason: result?.reason ?? (feature.properties.privacy === "Personal list" ? "skipped (personal list)" : "not checked"), rough_position: `${lat.toFixed(5)}, ${lon.toFixed(5)}` };
    return [];
  });
  out.title = "Saved places (verified locations)";
  out.records = { ...out.records, unlocated };
  out.details = { ...out.details, related: out.details.related };
  const quality = {};
  for (const feature of out.data.features) quality[feature.properties.coordinate_quality] = (quality[feature.properties.coordinate_quality] ?? 0) + 1;
  out.metadata = {
    ...out.metadata,
    assistantEstimates: estimates,
    coordinate_method: "Dropped-pin and review coordinates are exact. Positions decoded from the Google feature id (S2 cell) were looked up by name in OpenStreetMap within about 28 km; a place is drawn only when exactly one OpenStreetMap place has the same name or street address there, as an estimate with its source. Places that could not be verified have no pin and are listed in records.unlocated.",
    counts: { ...out.metadata.counts, features: out.data.features.length, coordinate_quality: quality, unlocated: Object.keys(unlocated).length },
    verification: { method: "tools/verify-saved-places.mjs", date: new Date().toISOString().slice(0, 10), box_km: BOX_KM },
  };
  for (const filter of out.filters) if (filter.field === "coordinate_quality" && Array.isArray(filter.options))
    filter.options = [...filter.options.filter(option => option.value !== ROUGH),
      ...(quality[VERIFIED] ? [{ value: VERIFIED, label: VERIFIED }] : [])];
  return validate(out);
}

async function main([input, output, dir, ...flags]) {
  if (!input || !output || !dir) throw Error("Usage: verify-saved-places.mjs <package.json> <output.json> <work-dir> [--limit N] [--include-personal]");
  const limit = flags.includes("--limit") ? Number(flags[flags.indexOf("--limit") + 1]) : Infinity;
  const personal = flags.includes("--include-personal");
  mkdirSync(dir, { recursive: true });
  const source = JSON.parse(readFileSync(input, "utf8"));
  const resultsFile = `${dir}/results.json`;
  let results = {};
  try { results = JSON.parse(readFileSync(resultsFile, "utf8")); } catch {}
  const geocode = createGeocoder({ dir, max: Infinity, maxResults: 10 });
  const todo = source.data.features.filter(feature => feature.properties.coordinate_quality === ROUGH &&
    (personal || feature.properties.privacy !== "Personal list")).slice(0, limit);
  let done = 0;
  for (const feature of todo) {
    // Failed lookups (e.g. a temporary 503) are tried again on the next run; decisions are kept.
    if (!results[feature.id] || results[feature.id].status === "error") {
      const { name, alternate_names: others = [] } = feature.properties;
      try {
        const { candidates } = await geocode({ query: name, limit: 10, viewbox: viewbox(feature.geometry.coordinates), namedetails: true });
        results[feature.id] = decide([name, ...others], candidates);
      } catch (error) {
        results[feature.id] = { status: "error", reason: error.message };
      }
      writeFileSync(resultsFile, JSON.stringify(results), { mode: 0o600 });
    }
    if (++done % 25 === 0 || done === todo.length) {
      const tally = {};
      for (const item of Object.values(results)) tally[item.status] = (tally[item.status] ?? 0) + 1;
      console.log(`${done}/${todo.length}`, JSON.stringify(tally));
    }
  }
  writeFileSync(output, JSON.stringify(buildPackage(source, results)), { mode: 0o600 });
  console.log("wrote", output);
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exit(1); });
