#!/usr/bin/env node
// A minimal, read-only MCP server over stdio (newline-delimited JSON-RPC 2.0) for the local Claude assistant.
// Usage: maptory-data-mcp.mjs <snapshot.json>. It reads only that file, re-reading it when it changes, and
// offers the query tools from assistant-data.mjs. The one exception to "read-only, offline" is geocode, which asks
// OpenStreetMap for place candidates (see geocode.mjs) and logs them next to the snapshot for the bridge.
import { readFileSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { createInterface } from "node:readline";
import { MAX_BATCH, TOOLS, checkGeocode, geocodeRows } from "./assistant-data.mjs";
import { createGeocoder } from "./geocode.mjs";

const snapshotPath = process.argv[2];
// Up to 100 lookups per message (one Claude run): enough for a list of 100 places, at one request per second.
const geocode = createGeocoder({ dir: dirname(snapshotPath), max: 100 });
const GEOCODE = {
  name: "geocode",
  description: "Look a place up in OpenStreetMap (Nominatim) to estimate a missing location. Returns up to 5 candidates with an id, name, kind, address and coordinates. Name the source and a row without a location; the query may only use words from that row's own cells, e.g. \"Central Park, Manhattan\". Narrow the area with countryCodes. Limited to 100 lookups per message.",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["sourceId", "row", "query"],
    properties: {
      sourceId: { type: "string" },
      row: { type: "string", description: "the row key from unmapped_rows" },
      query: { type: "string" },
      countryCodes: { type: "string", description: "ISO 3166-1 alpha-2 codes, comma separated, e.g. \"tr\"" },
      limit: { type: "integer", minimum: 1, maximum: 5 },
    },
  },
  run: (project, args) => {
    checkGeocode(project, args);
    return geocode({ query: args.query, countryCodes: args.countryCodes, limit: args.limit });
  },
};
const GEOCODE_ROWS = {
  name: "geocode_rows",
  description: `geocode for up to ${MAX_BATCH} rows in one call. Each item names a row without a location and a query made only of words from that row's own cells. Returns up to 3 candidates per row, or an error for that row. Shares the limit of 100 lookups per message.`,
  inputSchema: {
    type: "object", additionalProperties: false, required: ["sourceId", "rows"],
    properties: {
      sourceId: { type: "string" },
      rows: {
        type: "array", maxItems: MAX_BATCH,
        items: {
          type: "object", additionalProperties: false, required: ["row", "query"],
          properties: { row: { type: "string" }, query: { type: "string" }, countryCodes: { type: "string" } },
        },
      },
      countryCodes: { type: "string", description: "ISO 3166-1 alpha-2 codes for every row, e.g. \"de,tr\"" },
    },
  },
  run: (project, args) => geocodeRows(project, args, geocode),
};
const ALL = [...TOOLS, GEOCODE, GEOCODE_ROWS];
let cached = null, cachedAt = 0;
function project() {
  const changed = statSync(snapshotPath).mtimeMs;
  if (!cached || changed !== cachedAt) {
    cached = JSON.parse(readFileSync(snapshotPath, "utf8"));
    cachedAt = changed;
  }
  return cached;
}

const write = message => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");

async function handle(request) {
  const { id, method, params } = request;
  switch (method) {
    case "initialize":
      return { protocolVersion: params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} },
        serverInfo: { name: "maptory-data", version: "1.0.0" } };
    case "ping":
      return {};
    case "tools/list":
      return { tools: ALL.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) };
    case "tools/call": {
      const tool = ALL.find(item => item.name === params?.name);
      if (!tool) throw Object.assign(Error("Unknown tool: " + params?.name), { code: -32602 });
      try {
        const result = await tool.run(project(), params.arguments ?? {});
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (error) {
        return { content: [{ type: "text", text: error.message }], isError: true };
      }
    }
    default:
      if (id === undefined) return undefined;
      throw Object.assign(Error("Method not found: " + method), { code: -32601 });
  }
}

createInterface({ input: process.stdin }).on("line", async line => {
  if (!line.trim()) return;
  let request;
  try { request = JSON.parse(line); } catch { return write({ id: null, error: { code: -32700, message: "Parse error" } }); }
  if (request.id === undefined) return; // notifications such as notifications/initialized
  try {
    write({ id: request.id, result: await handle(request) });
  } catch (error) {
    write({ id: request.id, error: { code: error.code ?? -32603, message: error.message } });
  }
});
