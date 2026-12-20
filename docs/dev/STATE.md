# State

## Current

maptory is a local-first map workspace: plain JS + Vite + MapLibre, workspaces in IndexedDB, and an optional assistant on the dev server that uses the developer's own Claude Code. The code is MIT licensed (see README, NOTICE, SECURITY).

- **First start:** empty workspace. Five demos are offered (`public/demos/`, built by `tools/build-demos.mjs`): Natural Earth countries and cities, the New York City Subway, vegan places in Berlin and ramen shops in Tokyo (OpenStreetMap).
- **Tests:** browser tests start from `tests/fixtures/sample-rail.maptory.json`, a generated fictional network (`tools/make-test-fixture.mjs`). The dev server for tests sets it with `VITE_MAPTORY_INITIAL`.
- **Assistant containment:**
  - Claude has no built-in tools; its data tools are read-only.
  - `geocode` accepts only a row without a location and only words from that row (`checkGeocode`).
  - Web search is a separate session with no workspace access.
  - Data changes go through a Studio diff.
- **Interface:** English. `src/shell.css` holds the design tokens and the floating shell; `public/mark.svg` is the logo.

## Done

- OS-01 open-source readiness.
- OS-02 English-only interface. Assistant estimates are marked `maptory:location: estimated`; `validate()` migrates the old Turkish marker.

## Done: UI-04, one map and one Layers panel

Built from the approved mockups (frames A–D and 3, 4, 5, 7). Folders for layer groups come later.
- **The map:** its name at the top opens Rename, New map, Open map file, Export map file and Layer proposal file. "Untitled map" / "Empty map" when it has no title. A named map exports as `<name>.maptory.json`. The file format is unchanged.
- **One Layers panel** (`src/layer-panel.js`), with no Explore view:
  - Sources are collapsed rows: grip, eye, name, filter mark, layer colours, layer count and a ⋯ menu.
  - One source and one layer are open at a time. The open layer holds its key (with counts per value), its filters and its groups. Legend entries that belong to no layer form the source's key.
  - The list runs in drawing order, top first (`sourceOrder` in `src/workspace.js`). Drag the grip or use the arrow keys to reorder.
  - The source menu has Show only this, Zoom to, Expand/Collapse layers, Move up/down, Rename (inline), Records and details, and Remove. Records and details opens Review on that source.
  - All / Visible / Filtered views have counts. A strip shows the active filters with Clear, and another shows Show only with Show all again. There is also Collapse all.
  - One search finds layers by name and records in every source, grouped by layer: three rows each, then "+N more".
  - Picking a record on the map opens its source and layer in the list.
- **Add data** sits at the panel's foot, with files and example maps; examples always add sources. An empty map shows it as a welcome.
- **Review** (`src/editor.js`) only reviews. It covers file mapping, record checks, places without a pin, detail fields and assistant proposals. Its button says "Add to map" for new sources. It lays the draft onto the map as it is now, and refuses a proposal that no longer fits.
- **Menus** live in `src/menu.js`: arrow keys move between items, Esc closes the menu and focus returns to its button. On phones menus and layer options rise above the dock as sheets, and every control is at least 44 px.
- **Assistant setup:** when the bridge is missing, Claude Code isn't installed or the user is signed out, the panel shows three steps with Check again and a copy button for `claude auth login`. `/status` passes only `signedIn` (never the email or organisation).
- **Basemap:** a map-tools button picks Map, Satellite or Hybrid, apart from the light/dark theme, and is remembered (`maptory.basemap`). The imagery is Sentinel-2 cloudless 2025 by EOX (no key; non-commercial use with credit, see README). Hybrid lays the OpenFreeMap names, main roads and borders over it. The basic view without WebGL hides the button.
- **Fresh install:** opens the examples as ordinary, removable sources (World countries, Major cities, NYC Subway, Berlin vegan, Tokyo ramen; `starter` in `catalog.json`), saved at once. Ids come from `src/id.js`, which works without `crypto.randomUUID` (plain-http LAN, e.g. an iPad).
- **Phone over Tailscale:** `npm run serve:tailnet` (port 5180, `MAPTORY_TAILNET=1`) plus `tailscale serve --https=8443`. The bridge then also answers this Mac's own tailnet name, only for the owner's `Tailscale-User-Login` (`allowed()`, `tools/tailnet.mjs`, SECURITY.md). A manifest and icons make it an "Add to Home Screen" app. On this Mac a worktree `~/Projects/maptory-local` detached at `main` is served by launchd (`com.maptory.local`, synced every 2 min by `com.maptory.local-sync` with `tools/local-serve-sync.sh`), so the phone shows what is on main. Never Funnel.
- **Earlier phases (UI-03)** stay as built: hover and tap tolerance, the picker for overlapping records, bottom sheets on phones, flat surfaces and the data palette. `docs/ux-audit-2026-12-19.md` has the audit.

Reviewed by the maintainer and merged to main on 2026-12-19. Layer folders follow as UI-05.

## Done: UI-05, layer folders

Done on 2026-12-20; reviewed by the maintainer's go-ahead to finish and push.
- `project.folders` (`{ id, title, collapsed? }`); replaced by the UI-06 tree.
- Layers panel: a folder row (grip, chevron, name, source count, one eye for all, ⋯ menu: Zoom to, Collapse, Move up/down, Rename, Ungroup). A source's menu has Move to <folder>, New folder… and Take out of <folder>; Move up/down stay inside its folder. Changes have Undo; collapsing is saved but has none.
- Tests: `tests/folders.test.js`, `tests/browser/folders.spec.js`.

## Done: UI-09, saved maps

Done on 2026-12-20. IndexedDB version 2 (`src/workspace-storage.js`): the open map stays in `workspace/current` (now with `mapId`; old copies get one), other maps live in `maps` (summaries for the menu) and `map-data`; `openMap(db, id|null, keep)` moves maps in one transaction, `deleteMap`, `listMaps`. The map menu (`#map-list`, `renderMapList` in `main.js`) lists the open map (checked) and saved ones; switching saves the open map (an empty one is dropped), clears Undo and calls `assistant.reset()`. "New map" keeps the old map; "Delete map…" confirms and opens the next saved map or an empty one. "Open map file…" also opens the file as a new map (`openFile` → `switchMap(null)`); only when storage can't be read does it replace the map behind `#open-confirm` and Undo. While dragging, holding over a closed folder for 600 ms opens it (`openForDrop` in `layer-panel.js`); it stays open only if the drop lands inside (`actions.openFolder`). Tests: `tests/browser/saved-maps.spec.js` (switch, reload, delete, version 1 upgrade).

## Done: UI-08, place card

Done on 2026-12-20. `src/place-card.js` (`placeCard`, pure) recognises fields by name and value: rank (field or "N° 12 …" in the name), rating with scale and reviews, category chips (the layer's colour field first, in its colour), image (http(s) only), description (clamped with More), address parts joined, hours, price, links (http(s), `tel:`, `mailto:`, OpenStreetMap for points); a field that repeats the layer name is dropped; the rest is a list (first 6, then "More details"). `details()` in `src/panels.js` renders it. KML keeps the first `<img src>` as `image` (`firstImage`); a web table's image column keeps web addresses only; the web search prompt keeps photo, website, rating and description columns. The phone detail handle no longer covers the title. Tests: `tests/place-card.test.js`, `tests/browser/place-card.spec.js`.

## Done: UI-07, phone assistant

Done on 2026-12-20. On phones (≤700 px) the assistant is a fixed full-screen sheet, no longer a draggable bottom sheet: `--vvh`/`--vvtop` from `visualViewport` (in `src/assistant.js`) size it to what is visible above the keyboard; `keyboard-open` (visible height well below the tallest seen) hides the privacy note while typing; the dock hides while it is open; the message box is 16px so iOS does not zoom; viewport meta has `interactive-widget=resizes-content`. Checked in the iOS Simulator (Safari, real keyboard, a streamed reply, scroll by finger) and in `tests/browser/assistant.spec.js` with a keyboard-sized height.

## Done: UI-06, Layers panel tree

Done on 2026-12-20, from the maintainer's list after using UI-05.
- `project.tree` (nested `{ source }` / `{ folder, children }`) orders the list and, through `drawInOrder`, the drawing. Empty folders and subfolders (6 deep) are allowed; UI-05 files are read into a tree (`legacyTree`), `source.folder` is gone. Model: `treeOf`/`listEntries`, `moveNode`, `parentOf`, `folderSources`, `folderList`, `duplicateSource`, `addFolder(…, parentId)`, `removeFolder` (children take its place).
- Panel: drag anywhere in the tree (`dragItem`: before/after a row, middle of a folder = into it, own subtree excluded); "New folder" button in the footer; New subfolder and indented Move to in the menus; Duplicate; `ui.openSources`/`ui.openLayers` are sets; resize handle `#explorer-resize` (280–640 px, `localStorage` `maptory.panelWidth`, default 320); the Layers button lines up with the zoom buttons.
- Tests: `tests/folders.test.js`, `tests/browser/folders.spec.js` (drag into folders, subfolders, duplicate, resize, alignment).

## Done: AS-11, a page link becomes a map

Done on 2026-12-20, after the owner had to argue with the assistant over a ranking page with a KML map pack.
- KML loads like any file (Add data, the assistant's attach and Add): `src/xml.js` (small XML reader, no entity expansion), `src/kml.js` (placemarks with name, plain-text description, folders, ExtendedData; points, lines, polygons, MultiGeometry, gx:Track; placemarks without a location kept in `metadata.unmappedPlacemarks`). Downloads accept `.kml` and the KML content type, never an HTML page (`tools/safe-download.mjs`). KMZ is not read yet.
- Web search looks for a page's map file first (KML, GeoJSON, Google My Maps KML) and never tells the owner to convert one. With no file, it copies the page's list into `table` (text columns, no coordinates; `src/web-table.js`); Add attaches it, and "Find the locations" asks the assistant, which looks rows up with `geocode_rows` (50 per call, 100 per message, same row-word check). A reply may take up to 6 minutes.
- No mode switching needed: a message with a link goes to web search; the map assistant returns {"type": "web"} for web requests and the page passes the owner's message on. Web search gets the owner's earlier messages it has not seen (owner text only), so "do it" works as a follow-up; the map assistant gets web replies it missed as context.
- One click: dataset cards and repairs of attached files have "Add to map" (`addToMap` in `main.js`: addSources + Undo, Studio review stays a click away). A copied list is attached and located automatically (`then` queue in `assistant.js`).
- Replies stream: the bridge runs claude with `--include-partial-messages` and sends the StructuredOutput "message" as `text` events (`replyStreamer`, `partialMessage`); the panel grows a bubble the finished reply replaces.

## Active

No active task. Candidates are under Later.

## Later

Candidates for the maintainer:
- a hosted static demo;
- screenshots in the README.

## Verification

Run `npm run agent:verify -- full` before a release. It runs the agent check, the Node tests, the build and the Playwright suite.
