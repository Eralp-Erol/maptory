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
- **Earlier phases (UI-03)** stay as built: hover and tap tolerance, the picker for overlapping records, bottom sheets on phones, flat surfaces and the data palette. `docs/ux-audit-2026-12-19.md` has the audit.

Reviewed by the maintainer and merged to main on 2026-12-19. Layer folders follow as UI-05.

## Active: UI-05, layer folders

Group sources into named folders in the Layers panel (collapse, hide and reorder together); keep them in export and import. Not started.

## Later

Candidates for the maintainer:
- a hosted static demo;
- screenshots in the README.

## Verification

Run `npm run agent:verify -- full` before a release. It runs the agent check, the Node tests, the build and the Playwright suite.
