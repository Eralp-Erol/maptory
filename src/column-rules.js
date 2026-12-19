// AS-09: column rules. Claude names a rule and a column; the page runs it over every row. The rules are a closed set
// of deterministic transforms, so a large table can be repaired without Claude reading or rewriting each cell, and
// the owner sees exactly how many rows each rule changes, with examples, before anything is applied.
import { coordinate } from "./table-import.js";

export const MAX_RULES = 20, MAX_REPLACEMENTS = 200;

export const RULE_LABELS = {
  "decimal-comma": "Turn decimal commas into points",
  dms: "Convert degrees-minutes-seconds to decimal degrees",
  "swap-lat-lon": "Fix swapped latitude and longitude",
  "trim-unit": "Strip spaces and units",
  replace: "Replace values by matching",
};

const text = value => (value == null ? "" : String(value));
const COMMA = /^\s*[+-]?\d+,\d+\s*$/;
// 41°00'29.5"N, 41° 0.5' K, 41 00 29.5 N, N 41°00'29.5", -41°0'29" ; K/D/G/B are the Turkish compass letters.
const DMS = /^\s*([NSEWKDGB])?\s*([+-]?\d{1,3}(?:[.,]\d+)?)\s*(?:°|º|d|\s)\s*(?:(\d{1,2}(?:[.,]\d+)?)\s*(?:'|′|m|\s)\s*)?(?:(\d{1,2}(?:[.,]\d+)?)\s*(?:"|″|''|s)?\s*)?([NSEWKDGB])?\s*$/i;
const UNIT = /^\s*([+-]?\d+(?:[.,]\d+)?)\s*(?:°|º|%|[a-zçğıöşü]{1,6}\.?)\s*$/i;

const number = value => Number(String(value).replace(",", "."));

export function dmsValue(value) {
  const raw = text(value);
  if (!/[°º'′"″]|\d\s+\d|[NSEWKDGB]\s*$|^\s*[NSEWKDGB]/i.test(raw)) return null;
  const match = DMS.exec(raw);
  if (!match) return null;
  const [, before, degrees, minutes = "0", seconds = "0", after] = match;
  if (before && after) return null;
  const hemisphere = (before || after || "").toUpperCase();
  const [d, m, s] = [number(degrees), number(minutes), number(seconds)];
  if (![d, m, s].every(Number.isFinite) || m >= 60 || s >= 60) return null;
  let result = Math.abs(d) + m / 60 + s / 3600;
  if (d < 0 || degrees.startsWith("-") || "SWGB".includes(hemisphere) && hemisphere) result = -result;
  if (Math.abs(result) > 180) return null;
  return String(Math.round(result * 1e6) / 1e6);
}

// Each rule returns the new value of one cell, or null when the cell does not need it.
const CELL = {
  "decimal-comma": value => (COMMA.test(text(value)) ? text(value).trim().replace(",", ".") : null),
  dms: value => dmsValue(value),
  "trim-unit": value => {
    const raw = text(value);
    const unit = UNIT.exec(raw);
    if (unit && unit[0].trim() !== unit[1]) return unit[1];
    const trimmed = raw.replace(/\s+/g, " ").trim();
    return trimmed !== raw ? trimmed : null;
  },
  replace: (value, rule) => {
    const key = text(value).trim();
    return Object.hasOwn(rule.map, key) && rule.map[key] !== text(value) ? rule.map[key] : null;
  },
};

// Checks a rule list against the table's columns and mapping; returns normalized rules.
export function checkRules(rules, fields, mapping) {
  if (rules === undefined) return [];
  if (!Array.isArray(rules) || rules.length > MAX_RULES) throw Error(`At most ${MAX_RULES} column rules can be proposed.`);
  const known = new Set(fields);
  return rules.map(rule => {
    const id = rule?.rule;
    if (!(id in RULE_LABELS)) throw Error(`Unknown column rule: ${text(id)}.`);
    if (id === "swap-lat-lon") {
      const lat = rule.lat || mapping.lat, lon = rule.lon || mapping.lon;
      if (!known.has(lat) || !known.has(lon) || lat === lon) throw Error("The rule that swaps latitude and longitude needs two columns.");
      return { rule: id, lat, lon, reason: text(rule.reason).slice(0, 300) };
    }
    if (!known.has(rule.column)) throw Error(`Column not found: ${text(rule.column)}.`);
    const out = { rule: id, column: rule.column, reason: text(rule.reason).slice(0, 300) };
    if (id === "replace") {
      const pairs = Array.isArray(rule.replacements) ? rule.replacements : [];
      if (!pairs.length || pairs.length > MAX_REPLACEMENTS) throw Error(`A replace rule needs 1–${MAX_REPLACEMENTS} matches.`);
      out.map = Object.create(null);
      for (const pair of pairs) {
        if (typeof pair?.from !== "string" || typeof pair?.to !== "string" || pair.to.length > 2000) throw Error("Invalid replace match.");
        out.map[pair.from.trim()] = pair.to;
      }
    }
    return out;
  });
}

export const ruleLabel = rule => `${RULE_LABELS[rule.rule]} (${rule.rule === "swap-lat-lon" ? `${rule.lat} ↔ ${rule.lon}` : rule.column})`;

// Runs the rules in order over a copy of the rows. Every changed cell is reported with the rule's index, and each
// rule gets a preview: how many rows it changed and up to 3 examples.
export function applyRules(rows, rules) {
  const out = structuredClone(rows);
  const changes = [], previews = rules.map(rule => ({ label: ruleLabel(rule), rule: rule.rule, rows: 0, examples: [] }));
  rules.forEach((rule, index) => {
    const preview = previews[index];
    for (const [key, row] of Object.entries(out)) {
      let changed = false;
      const set = (column, after) => {
        changes.push({ row: key, column, before: row[column] ?? null, after, rule: index });
        row[column] = after;
        changed = true;
      };
      if (rule.rule === "swap-lat-lon") {
        const lat = coordinate(row[rule.lat], 180), lon = coordinate(row[rule.lon], 180);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) <= 90 || Math.abs(lon) > 90) continue;
        const [a, b] = [text(row[rule.lat]), text(row[rule.lon])];
        if (preview.examples.length < 3) preview.examples.push({ row: key, before: `${a}, ${b}`, after: `${b}, ${a}` });
        set(rule.lat, b);
        set(rule.lon, a);
      } else {
        const after = CELL[rule.rule](row[rule.column], rule);
        if (after === null || after === text(row[rule.column])) continue;
        if (preview.examples.length < 3) preview.examples.push({ row: key, before: text(row[rule.column]), after });
        set(rule.column, after);
      }
      if (changed) preview.rows++;
    }
  });
  return { rows: out, changes, previews };
}

// Per-column statistics for Claude: what kinds of values a column holds, so it can propose rules without reading
// every row. Counts are over all rows; top values are clipped.
export function columnProfile(rows, columns, { top = 10 } = {}) {
  const list = Object.values(rows);
  return columns.map(column => {
    const stats = { column, values: list.length, blank: 0, decimal: 0, decimalComma: 0, dms: 0, latitudeRange: 0,
      longitudeOnly: 0, outOfRange: 0, withUnit: 0, padded: 0, distinct: 0, top: [] };
    const counts = new Map();
    for (const row of list) {
      const raw = row[column];
      const value = text(raw);
      if (!value.trim()) { stats.blank++; continue; }
      if (counts.size < 5000 || counts.has(value)) counts.set(value, (counts.get(value) ?? 0) + 1);
      if (value !== value.trim()) stats.padded++;
      const n = coordinate(value.trim(), Infinity);
      if (Number.isFinite(n)) {
        stats.decimal++;
        if (Math.abs(n) <= 90) stats.latitudeRange++;
        else if (Math.abs(n) <= 180) stats.longitudeOnly++;
        else stats.outOfRange++;
      } else if (COMMA.test(value)) stats.decimalComma++;
      else if (dmsValue(value) !== null) stats.dms++;
      else if (UNIT.test(value)) stats.withUnit++;
    }
    stats.distinct = counts.size;
    stats.top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, top).map(([value, count]) => ({ value: value.slice(0, 80), count }));
    return stats;
  });
}
