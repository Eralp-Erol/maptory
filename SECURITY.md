# Security

## Reporting a vulnerability

Please report security issues privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue for them. Reports are answered on a best-effort basis; this is a personal open-source project.

## What maptory trusts and what it does not

maptory is a local tool. The static build (`npm run build`) is a set of files that runs entirely in the browser. It has no server, no accounts and no telemetry.

- **Imported files are untrusted.** Values are rendered as text, never as HTML. Coordinates are validated. Links are shown only for `http:`, `https:`, `tel:` and `mailto:` addresses. Nothing in a file is executed. A picture field is shown only from an `http(s)` address, loaded lazily and without a referrer (`src/place-card.js`); showing it fetches it from that site.
- **Storage is local.** The workspace and assistant history live in the browser's IndexedDB for one origin. Anyone with access to that browser profile can read them.
- **Network.** The basemap is loaded from OpenFreeMap. Apart from the optional assistant, maptory makes no other requests.

## The optional assistant (development server only)

`npm run dev` adds a bridge (`tools/claude-bridge.mjs`) that runs the user's own `claude` CLI. It is not part of the static build.

| Risk | Mitigation |
| --- | --- |
| Another site or device calls the bridge | Requests must come from a loopback address, with a `127.0.0.1`/`localhost` Host header, a same-origin `Origin` and a custom `x-maptory` header, which forces a CORS preflight that is never answered. |
| The owner's other devices (opt-in, `npm run serve:tailnet`) | Only with `MAPTORY_TAILNET=1`. Tailscale Serve proxies from loopback, so the loopback peer check still applies. The Host must be this computer's own tailnet name (read from `tailscale status`, not any `*.ts.net`), an `Origin`, when sent, the same name over `https`, and `Tailscale-User-Login` the computer owner's own login, so other members of a shared tailnet are refused. Never expose it with Tailscale Funnel. |
| Claude touches the computer | Claude runs with `--tools ""` (no shell, files or web), `--setting-sources ""` (no user hooks or settings) and `--strict-mcp-config`, in an empty working folder. `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are removed from its environment. |
| A planted instruction in an imported file (prompt injection) leaks data | Workspace tools are read-only. The only outbound tool, the OpenStreetMap place lookup, accepts only a row that has no location and only words found in that row's own cells (`checkGeocode`). It is rate-limited to 1 request per second and 100 per message; the batch form (`geocode_rows`, up to 50 rows) checks every row the same way. Claude is told to treat file content as data and to report text addressed to it. |
| A reply changes data unnoticed | Replies are checked against the workspace. Data changes open in Studio as a diff and need **Apply**. View changes are reversible. Estimated coordinates must come from a candidate OpenStreetMap actually returned. |
| A web page steers dataset search | Web search runs in a separate session without the workspace. Downloads happen only on the user's click, only from public `http(s)` addresses (each DNS answer and redirect is checked), up to 50 MB, 30 seconds and 3 redirects, and only as CSV, JSON, GeoJSON or KML. A message with a link, or one the map assistant hands on (an action without content), goes to web search with only the owner's own words: the new message and earlier owner messages the web session has not seen (`webEarlier` in `tools/claude-bridge.mjs`); the workspace brief and the map assistant's replies are never sent. The other way, the map assistant gets web search's replies as context, marked as web content and data; it still has only read-only tools and the row-bound lookup. Nothing is downloaded until the owner presses Add to map, which downloads the file and adds it as a new source with Undo; a copied list is looked up in OpenStreetMap without a click (row words only) and also waits for Add to map. A list of places copied from a page (`table`) is text only: coordinate columns are dropped (`src/web-table.js`), so its rows get locations only from OpenStreetMap candidates. KML is read by a small XML reader (`src/xml.js`) that skips doctypes and decodes only the predefined and numeric entities, so a file cannot pull in other content or expand. |

Prompt injection cannot be fully prevented by any language model integration. The design goal is that a malicious file can at worst produce a misleading answer or a proposal you can see and reject, not exfiltrate your data or change it silently. Run the development server only on a machine you trust, and do not expose it to a network (`--host`); the tailnet mode above is the one supported way to reach it from your own devices.
