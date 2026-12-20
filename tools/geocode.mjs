// Place lookups for the assistant's estimated locations, from OpenStreetMap Nominatim (free, no key).
// This is the assistant's only network call. Only the query text Claude writes leaves the machine.
// Nominatim's usage policy asks for at most one request per second, an identifying User-Agent and caching:
// requests are spaced, answers are cached in the private snapshot folder, and each message may make a
// limited number of lookups. Every candidate returned is logged, so the bridge can tell the page which
// coordinates really came from OpenStreetMap; an estimate that is not one of them is refused.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const NOMINATIM = "https://nominatim.openstreetmap.org/search";
export const USER_AGENT = "maptory-local-assistant/1.0 (personal map tool running on localhost)";
export const LOG_FILE = "geocoded.jsonl";
const CACHE_FILE = "geocode-cache.json";
const ADDRESS = ["house_number", "road", "neighbourhood", "suburb", "quarter", "city_district", "district", "county", "town", "city", "province", "state", "country"];

export function toCandidate(item, query) {
  const address = Object.fromEntries(ADDRESS.filter(key => item.address?.[key]).map(key => [key, String(item.address[key])]));
  return {
    candidate: `${item.osm_type}/${item.osm_id}`,
    name: String(item.name || String(item.display_name ?? "").split(",")[0]),
    label: String(item.display_name ?? ""),
    kind: `${item.category ?? item.class}/${item.type}`,
    address,
    lat: Number(item.lat),
    lon: Number(item.lon),
    query,
    // Other names of the place (name:en, alt_name, ...), only when the lookup asked for them.
    ...(item.namedetails ? { names: [...new Set(Object.entries(item.namedetails)
      .filter(([key]) => /^(name(:[a-z]{2})?|alt_name|official_name|short_name|old_name)$/.test(key)).map(([, value]) => String(value)))].slice(0, 12) } : {}),
  };
}

export function createGeocoder({ dir, url = process.env.MAPTORY_GEOCODER_URL || NOMINATIM, fetch = globalThis.fetch,
  gap = 1100, max = 25, maxResults = 5, sleep = ms => new Promise(ok => setTimeout(ok, ms)) }) {
  let used = 0, last = 0;
  const cacheFile = join(dir, CACHE_FILE), logFile = join(dir, LOG_FILE);
  const readCache = () => {
    try { return existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) : {}; } catch { return {}; }
  };
  // viewbox [west, south, east, north] limits results to an area, e.g. around a rough position, when bounded.
  return async function geocode({ query, countryCodes, limit = 5, viewbox, namedetails = false } = {}) {
    query = String(query ?? "").trim();
    if (!query || query.length > 200) throw Error("query must be 1-200 characters, e.g. \"Central Park, Manhattan, New York\"");
    const codes = typeof countryCodes === "string" && /^[a-z]{2}(,[a-z]{2})*$/i.test(countryCodes) ? countryCodes.toLowerCase() : "";
    const count = Math.min(Math.max(1, limit | 0), maxResults);
    const box = Array.isArray(viewbox) && viewbox.length === 4 && viewbox.every(Number.isFinite)
      ? viewbox.map(value => Math.round(value * 1e4) / 1e4) : null;
    const key = JSON.stringify([query.toLowerCase().replace(/\u0307/g, ""), codes, count, ...(box ? [box] : []), ...(namedetails ? ["names"] : [])]);
    const cache = readCache();
    let items = cache[key];
    if (!items) {
      if (used >= max) throw Error(`Lookup limit reached (${max} per message). Leave the remaining rows without a location.`);
      used++;
      const wait = last + gap - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
      const params = new URLSearchParams({ q: query, format: "jsonv2", addressdetails: "1", limit: String(count), "accept-language": "en" });
      if (codes) params.set("countrycodes", codes);
      if (box) params.set("viewbox", box.join(",")), params.set("bounded", "1");
      if (namedetails) params.set("namedetails", "1");
      const response = await fetch(`${url}?${params}`, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } });
      if (!response.ok) throw Error(`OpenStreetMap lookup failed (${response.status}).`);
      items = await response.json();
      if (!Array.isArray(items)) throw Error("OpenStreetMap returned an unexpected answer.");
      writeFileSync(cacheFile, JSON.stringify({ ...readCache(), [key]: items }), { mode: 0o600 });
    }
    const candidates = items.map(item => toCandidate(item, query))
      .filter(item => Number.isFinite(item.lat) && Math.abs(item.lat) <= 90 && Number.isFinite(item.lon) && Math.abs(item.lon) <= 180);
    for (const item of candidates) appendFileSync(logFile, JSON.stringify(item) + "\n", { mode: 0o600 });
    return { query, source: "OpenStreetMap Nominatim", candidates, lookupsLeft: max - used };
  };
}

// The candidates logged during one message, deduplicated; read by the bridge after Claude answers.
export function loggedCandidates(dir, limit = 600) {
  const file = join(dir, LOG_FILE);
  if (!existsSync(file)) return [];
  const seen = new Map();
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const item = JSON.parse(line);
      if (!seen.has(item.candidate)) seen.set(item.candidate, item);
    } catch {}
  }
  return [...seen.values()].slice(0, limit);
}
