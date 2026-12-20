# maptory

**Open your own geographic data, explore it on a map, and keep it on your computer.**

maptory is a small, local-first map workspace that runs in the browser. Drop in CSV, JSON, GeoJSON or KML files, or a self-contained `.maptory.json` package. You can then:

- search and filter records, and read their details and linked records;
- combine several sources as layers and style them;
- repair tables whose coordinates are messy;
- export everything again, with nothing lost.

There is no backend and no account. Your workspace lives in the browser's IndexedDB.

It is a utility and a reference project, not a hosted product. It is built with plain JavaScript, [Vite](https://vite.dev) and [MapLibre GL JS](https://maplibre.org).


## Quick start

You need [Node.js](https://nodejs.org) 20.19+ or 22.12+ and npm.

```sh
git clone https://github.com/Eralp-Erol/maptory.git
cd maptory
npm ci
npm run dev
```

Open the address Vite prints (usually http://localhost:5173). A fresh install starts with an **empty workspace**. Load one of the demos from the panel, or add your own file with **Add file**.

### Demos

The demos span several continents and kinds of data. They are built by `tools/build-demos.mjs` from openly licensed data, and each one keeps its source and license inside the file.

| Demo | What it shows | Data |
| --- | --- | --- |
| **World countries** | 177 country polygons coloured by continent, filterable by continent and income group | [Natural Earth](https://www.naturalearthdata.com), public domain |
| **Countries and major cities** | Two sources on one map: countries plus 243 cities, with capitals as their own layer | Natural Earth, public domain |
| **New York City Subway** | 23 services in their official colours and 454 stations, filterable by line | © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL |
| **Vegan places in Berlin** | 1,904 restaurants, cafés and ice-cream shops: fully vegan places and places with vegan options, filterable by type and cuisine | © OpenStreetMap contributors, ODbL |
| **Ramen shops in Tokyo** | 1,579 ramen restaurants in central Tokyo, with English names where they exist | © OpenStreetMap contributors, ODbL |

## Your data stays local

- Files you open are parsed in the browser. The workspace is saved in IndexedDB for that browser profile and address. Use **Export** to keep a backup or to move it elsewhere.
- **Several maps.** The map name at the top opens the map menu, which lists your saved maps with their number of sources and last edit. Choosing one saves the open map and opens the other; **New map** and **Open map file…** keep the current map in the list and start a new one; **Delete map…** asks first and removes only the open map. Undo and the assistant's conversation start fresh with each map.
- The only network traffic is the basemap. Tiles, fonts and sprites come from [OpenFreeMap](https://openfreemap.org), which serves OpenStreetMap data. If the basemap is unavailable, your data is still drawn.
- The Satellite and Hybrid basemaps (the map button under the zoom controls) load [Sentinel-2 cloudless 2025](https://s2maps.eu) imagery by EOX IT Services GmbH, which contains modified Copernicus Sentinel data. EOX allows non-commercial use with this credit; a commercial deployment needs an EOX licence. When either is on, the area you view is requested from EOX.
- The optional assistant (below) is the one feature that sends data to an outside service, and only when you use it.

## Working with data

- **Open and export.** **Open** replaces the workspace with a `.maptory.json` file. maptory asks first and offers to export the current one, and **Undo** brings it back. **Export** saves the whole workspace.
- **Several sources.** Each source keeps its own search, filters and view. The map shows all of them. **Layers** toggles sources, layers and groups. **Show all** fits every visible result.
- **Folders.** "New folder" at the foot of the Layers panel makes an empty folder. Drag a source or a folder by its grip onto a folder to put it inside, or between rows to place it; folders hold subfolders, up to six deep. The ⋯ menus do the same (Move to, New folder…, New subfolder, Take out, Move up and down). A folder collapses, hides and moves with everything in it, and Ungroup leaves its contents in its place. Folders are saved with the map and in exported files.
- **Place card.** Clicking a record opens a card laid out by what the record has: a rank badge, rating, categories, a picture, the description, the address, opening hours and links (website, phone, email, OpenStreetMap), then the other fields. A metro station shows just its name, lines and a few rows. A picture comes from an image field (or the first picture in a KML description) and is fetched from that site when the card opens. Web search keeps a page's photo, website and rating columns when it copies a list.
- **Duplicate.** A source's ⋯ menu makes a copy with its own visibility, style and filters, so the same data can sit in several folders. Each copy stores the data again.
- **Panel.** Several sources, layers and folders can be open at once. Drag the panel's right edge to make it wider (280 px up to 640 px; double-click resets it, arrow keys step it).
- **Studio** adds and removes sources, sets draw order, styles, groups and detail fields, and reviews proposals. Nothing changes until **Apply**, and **Undo** reverses it. Original files are never modified.
- **Tables.** CSV files and JSON record arrays go through a mapping review. You choose the title, latitude and longitude columns, and see how many rows map, which are blank and which are invalid. Every original row is kept, mapped or not.
- **Google Maps saved lists.** CSVs from Google Takeout's *Saved* export can become one source with a layer per list. Places are joined only by explicit Google identifiers, never by name.
- **Proposals.** A layer change can be pasted in as a JSON proposal and reviewed as a diff before it is applied. See [docs/assistant-proposals.md](docs/assistant-proposals.md).

## Optional: the local Claude assistant

When you run `npm run dev`, an **Assistant** button appears in the dock. It lets you chat with Claude about the open workspace:

- ask questions and get counts;
- have it change the view;
- get proposals for layer changes;
- have it check and repair a table before importing it;
- search the web for open datasets to add, or turn a page into a map: paste a link and it finds the page's map file (KML, GeoJSON, CSV), or, when there is none, copies the page's list of places and finds each one in OpenStreetMap by itself. One click on **Add to map** puts it on the map as a new source; Undo takes it off.
- reply as it writes, word by word, like a chat.

**It uses your own Claude Code installation and your own Claude account.** maptory has no API key, no server and no account of its own. To use the assistant:

1. Install [Claude Code](https://docs.claude.com/en/docs/claude-code/overview) so that the `claude` command works in your terminal.
2. Sign in once with `claude login`. A Claude subscription or Console account is used, as configured in Claude Code. maptory never reads or stores your credentials, and it does not pass `ANTHROPIC_API_KEY` from its environment to Claude.
3. Run `npm run dev`. If `claude` is missing or signed out, the panel says so. Everything else in maptory works without it.

The assistant exists only on the development server. `npm run build` produces a static site without the bridge or the button.

**What leaves your computer when you use it:**

- Your messages, a short summary of the workspace (sources, layers, filter values with counts) and the records Claude looks up go to Anthropic through your Claude account.
- When Claude estimates a missing location, the place name goes to OpenStreetMap's [Nominatim](https://nominatim.org), at most once a second.
- In web search mode, Claude searches the web for you and sees only your message, not your workspace.

**How it is contained.** Imported files are untrusted: a cell can contain text written to steer an assistant. So the bridge (`tools/claude-bridge.mjs`) runs Claude with these limits:

- **No built-in tools.** Claude has no shell, no file access and no web access in workspace mode. It gets no user settings, hooks or other MCP servers, and it works in an empty folder.
- **Read-only data tools.** It only gets query tools over a snapshot of the workspace (`tools/maptory-data-mcp.mjs`).
- **Location lookups are tied to one row.** The place lookup is the only tool that reaches the internet. It accepts only a row that has no location yet, and only words from that row's own cells, also when it looks up to 50 rows in one call (`geocode_rows`), at most 100 per message. A planted instruction therefore cannot send other rows, notes or the workspace summary out (`checkGeocode` in `tools/assistant-data.mjs`).
- **Nothing applies itself.** Every reply is checked against the workspace before it is shown. Data changes (mappings, repairs, layer proposals, estimated locations) open in Studio as a diff and apply only when you press **Apply**. View changes can be undone with one click. Estimated coordinates are taken only from places OpenStreetMap actually returned, and are marked as estimates.
- **Web search is separate.** It runs as a separate session that never sees the workspace. Files are downloaded only when you press **Add**, only from public http(s) addresses (never this computer or the local network), up to 50 MB, and only as CSV, JSON, GeoJSON or KML. You don't have to switch modes: a message with a link goes to web search, and when you ask the map assistant for something on the web it passes your message on. It is one conversation: web search gets your own earlier messages for context (never the workspace or the map assistant's replies), and the map assistant sees what web search found. A list it copies from a page arrives as text only: coordinates are never taken from Claude, so a copied table starts without locations, and each place gets one from OpenStreetMap, marked as an estimate, or stays without one. Check a copied list against the page; Claude copies it through a summarising reader.
- **The bridge only answers this computer.** It accepts requests only from loopback addresses, with the page's own origin and a custom header. The one exception is opt-in: `npm run serve:tailnet`, below.

Replies are shown as plain text. Claude is also told to treat file contents as data and to point out text that tries to give it instructions. Prompt injection cannot be ruled out completely, though, so review proposals before applying them. See [SECURITY.md](SECURITY.md) for the full model.

The panel offers a model choice (Opus, Sonnet, Haiku or the CLI default) and a history of past conversations. Both are stored only in this browser.

### Use it on your phone (Tailscale)

The assistant needs the development server on your computer, but your phone or tablet can use it through [Tailscale](https://tailscale.com), over HTTPS and only inside your own tailnet:

1. Install Tailscale on the computer and the phone, signed in to the same account.
2. On the computer, run `npm run serve:tailnet` (port 5180), then publish it to your tailnet: `tailscale serve --bg --https=8443 http://127.0.0.1:5180`.
3. On the phone, open `https://<computer>.<tailnet>.ts.net:8443`. In Safari choose **Share › Add to Home Screen** to open maptory like an app.

On a phone the assistant opens full screen and fits above the keyboard while you type, with the conversation scrolling above the message box; × closes it.

In this mode the dev server accepts only this computer's own tailnet name as a host, and the assistant answers only requests that Tailscale Serve marks as coming from the computer owner's own Tailscale login. Other people on a shared tailnet can see the map but not the assistant. **Never use Tailscale Funnel**: it would put the page, and Claude Code signed in with your account, on the public internet. Turn it off with `tailscale serve --https=8443 off`.

To keep it running, serve a separate worktree detached at `main` with a login item (for example a launchd agent running `npm run serve:tailnet`). `tools/local-serve-sync.sh` moves that worktree to `main`'s latest commit; run it every few minutes, so the phone always gets what is on `main` and never a branch you are working on. Data on the phone stays in the phone's browser; it is a separate copy from the one on your computer.

## File format

A package includes `format: "maptory"`, `version: 1`, a stable `id`, a display `title`, and the following sections. The [bundled demos](public/demos/) are complete examples.

| Section              | Behavior                                                                                                                                                                                                                                                                                                    |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data`               | GeoJSON FeatureCollection using WGS84 longitude/latitude. All six simple and multi geometries are supported. IDs are unique. Missing IDs receive the source index.                                                                                                                                          |
| `layers[]`           | Draw order, bottom to top. Each layer has `id`, `label`, `geometry` (Point, LineString or Polygon family), `style`, optional initial `visible`, and optional `where: {field, values}`. Multi geometries use their family layer. A feature can appear in more than one layer and counts once in the results. |
| `style`              | Required hex `color`. Optional `colorField` reads a feature color or looks it up in `colors`. `size` sets radius or line width in pixels. `zoomSizes` supplies ascending zoom/size pairs. `opacity` and line `dash` are optional.                                                                           |
| `filters[]`          | Each has a `field`, `label` and optional explicit `options` with string values and labels. Otherwise the viewer derives options from scalar and array properties. Active filters combine with AND. Array fields match any matching element.                                                                 |
| `legend[]`           | Ordered entries with `label`, hex `color` and `symbol` (dot, line, dash, dotted or area). Omit to use default layer swatches.                                                                                                                                                                               |
| `details`            | `titleField` and ordered `fields` containing a property key and human-readable label. `related[]` entries join a feature's scalar or array-valued `field` to a named record `table`, with their own `label`, `titleField` and `fields`.                                                                     |
| `records`            | Named tables of records keyed by ID. Every reference declared by a join must resolve within the file.                                                                                                                                                                                                       |
| `source`, `metadata` | Optional attribution with a title and HTTP(S) URL. Additional provenance, source tables and extension metadata travel with the file.                                                                                                                                                                        |

A whole map is saved as `format: "maptory-workspace"`, `version: 1`, with `sources[]` (each an `id` and its package as `dataset`, plus optional `visible`), `groups[]` and `revision`. Optional fields: a `title`, a `layerOrder` of layer keys, `folders[]` of `{ id, title, collapsed? }` and a `tree` that orders the Layers list: a nested list of `{ "source": id }` and `{ "folder": id, "children": [...] }`, the top drawn first. Files from before the tree (a `folder` named on each source) are read into one. Files without the optional fields open unchanged.

## Development

```sh
npm test                      # Node unit tests
npm run build                 # static build in dist/
npx playwright install chromium
npm run test:e2e              # browser tests (Playwright)
```

The browser tests start a dev server that opens `tests/fixtures/sample-rail.maptory.json`, a generated, fictional rail network made by `tools/make-test-fixture.mjs`. Any build can start from a package in the same way with `VITE_MAPTORY_INITIAL=<url>`. A Chromium executable can be chosen with `MAPTORY_CHROMIUM`.

| Location | Responsibility |
| --- | --- |
| `src/dataset.js`, `src/legacy.js` | Validate packages and coordinates, import raw GeoJSON |
| `src/query.js` | Layer predicates, filters, search, symbol colours and bounds |
| `src/map.js`, `src/fallback-map.js` | MapLibre rendering and the SVG fallback when WebGL is unavailable |
| `src/panels.js`, `src/editor.js` | Explorer, legend, details and Studio |
| `src/table-import.js`, `src/saved-lists.js`, `src/column-rules.js`, `src/repair.js` | Table and saved-list import, column rules and repairs |
| `src/workspace.js`, `src/workspace-storage.js` | Workspace model and versioned IndexedDB storage |
| `src/assistant*.js` | Assistant panel, its reply contract and history |
| `src/shell.css`, `src/style.css` | Design tokens and interface styles |
| `tools/claude-bridge.mjs`, `tools/maptory-data-mcp.mjs`, `tools/assistant-data.mjs`, `tools/geocode.mjs`, `tools/safe-download.mjs` | Dev-server assistant bridge and its tools |
| `tools/build-demos.mjs`, `tools/make-test-fixture.mjs` | Rebuild the demos and the test fixture |
| `public/demos/` | Demo workspaces |

[CONTRIBUTING.md](CONTRIBUTING.md) explains how changes are made and tested. [AGENTS.md](AGENTS.md) holds the same rules for coding agents.

## License

The code is released under the [MIT License](LICENSE). The demo data keeps its own licenses: Natural Earth is public domain, and the New York, Berlin and Tokyo demos are © OpenStreetMap contributors under the ODbL. The basemap and the bundled renderer carry their own notices. See [NOTICE.md](NOTICE.md).
