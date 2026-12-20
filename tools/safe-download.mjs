// AS-10: downloads a dataset file the owner chose from the assistant's web search. The URL came from a web page, so
// it is untrusted: only http(s), only public addresses (checked on every DNS answer the connection actually uses, so
// a name cannot later resolve to this computer or the local network), at most 3 redirects, each checked again, a
// size cap and a timeout. Only CSV, JSON, GeoJSON and KML are accepted; the page parses and validates the text.
import http from "node:http";
import https from "node:https";
import { lookup as dnsLookup } from "node:dns";
import { BlockList, isIP } from "node:net";

export const MAX_DOWNLOAD = 50 * 1024 * 1024;
const PRIVATE = new BlockList();
for (const [address, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]]) PRIVATE.addSubnet(address, prefix, "ipv4");
// IPv4-mapped IPv6 (::ffff:a.b.c.d) is checked as the IPv4 address it carries; BlockList would match every IPv4
// address against an ::ffff:0:0/96 rule.
for (const [address, prefix] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]]) PRIVATE.addSubnet(address, prefix, "ipv6");

export function publicAddress(address) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return publicAddress(mapped[1]);
  if (/^::ffff:/i.test(address)) return false;
  const family = isIP(address);
  if (!family) return false;
  return !PRIVATE.check(address, family === 6 ? "ipv6" : "ipv4");
}

const FORMATS = { csv: /\.(csv|tsv)$/i, geojson: /\.geojson$/i, json: /\.json$/i, kml: /\.kml$/i };
const REFUSED = /\.(zip|shp|kmz|gpkg|xlsx?|gz|7z|rar|pdf)$/i;

export function fileName(url, type = "") {
  const name = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? "data").replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(0, 80) || "data";
  if (Object.values(FORMATS).some(pattern => pattern.test(name))) return name;
  if (/csv/i.test(type)) return name + ".csv";
  if (/kml/i.test(type)) return name + ".kml";
  if (/geo\+json/i.test(type)) return name + ".geojson";
  if (/json/i.test(type)) return name + ".json";
  return null;
}

export class DownloadError extends Error {}

// isAllowed decides on each resolved address; tests pass their own to reach a local server.
export function download(url, { maxBytes = MAX_DOWNLOAD, timeout = 30000, redirects = 3, isAllowed = publicAddress } = {}) {
  return new Promise((resolve, reject) => {
    const fail = message => reject(new DownloadError(message));
    let target;
    try { target = new URL(url); } catch { return fail("Invalid address."); }
    if (!["http:", "https:"].includes(target.protocol)) return fail("Only http and https addresses can be downloaded.");
    if (target.username || target.password) return fail("Addresses that contain a user name are not downloaded.");
    if (REFUSED.test(target.pathname)) return fail("This file type is not supported; CSV, JSON, GeoJSON or KML is required.");
    // Every address the connection uses passes the check, including literal IPs (which skip DNS).
    const lookup = (host, options, done) => dnsLookup(host, { ...options, all: true }, (error, addresses) => {
      if (error) return done(error);
      const allowed = addresses.filter(item => isAllowed(item.address));
      if (!allowed.length) return done(new DownloadError("Downloads from the local network or this computer are not allowed."));
      if (options.all) return done(null, allowed);
      done(null, allowed[0].address, allowed[0].family);
    });
    if (isIP(target.hostname.replace(/^\[|\]$/g, "")) && !isAllowed(target.hostname.replace(/^\[|\]$/g, "")))
      return fail("Downloads from the local network or this computer are not allowed.");
    const client = target.protocol === "https:" ? https : http;
    const request = client.get(target, { lookup, timeout, headers: { "User-Agent": "maptory-local-assistant/1.0", Accept: "text/csv, application/json, application/geo+json, application/vnd.google-earth.kml+xml, text/plain;q=0.5" } }, response => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume();
        if (redirects <= 0) return fail("Too many redirects.");
        return download(new URL(response.headers.location, target).href, { maxBytes, timeout, redirects: redirects - 1, isAllowed }).then(resolve, reject);
      }
      if (status !== 200) { response.resume(); return fail(`The server returned ${status}.`); }
      const type = String(response.headers["content-type"] ?? "");
      const name = fileName(target.href, type);
      if (!name) { response.resume(); return fail("This file type is not supported; CSV, JSON, GeoJSON or KML is required."); }
      if (Number(response.headers["content-length"]) > maxBytes) { response.destroy(); return fail("The file is over the 50 MB limit."); }
      const chunks = [];
      let size = 0;
      response.on("data", chunk => {
        size += chunk.length;
        if (size > maxBytes) { response.destroy(); fail("The file is over the 50 MB limit."); }
        else chunks.push(chunk);
      });
      response.on("end", () => {
        if (size > maxBytes) return;
        const text = Buffer.concat(chunks).toString("utf8");
        // KML is XML; any other markup is a web page (a login, an error or the dataset's page), not the file.
        const kml = name.endsWith(".kml") && /^\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*<(\w+:)?kml[\s>]/.test(text);
        if (/^\s*</.test(text) && !kml) return fail("The address returned a web page, not a data file.");
        if (name.endsWith(".kml") && !kml) return fail("The address did not return a KML file.");
        resolve({ name, text, url: target.href, size, type });
      });
      response.on("error", () => fail("The download was cut off."));
    });
    request.on("timeout", () => { request.destroy(); fail("The download timed out."); });
    request.on("error", error => fail(error instanceof DownloadError ? error.message : "The file could not be downloaded."));
  });
}
