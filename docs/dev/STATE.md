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

## Next

No task is queued. Candidates for the maintainer:
- a hosted static demo;
- screenshots in the README.

## Verification

Run `npm run agent:verify -- full` before a release. It runs the agent check, the Node tests, the build and the Playwright suite.
