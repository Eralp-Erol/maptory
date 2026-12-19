# maptory — instructions for coding agents

These rules apply to Codex, Claude Code and any other coding agent working in this repository. Human contributors follow [CONTRIBUTING.md](CONTRIBUTING.md), which says the same things.

## Start of a session
1. Run `git status --short --branch` and `npm run agent:context`. Read the active task in `docs/dev/queue.json`, `docs/dev/STATE.md` and only the code and tests the task touches.
2. Respect existing uncommitted work and the checked-out branch. Never reset, stash, overwrite or force-push work you did not make.
3. Work through implementation, tests and handoff, and keep the scope to one task.
4. Use targeted searches. Don't dump demo JSON, lockfiles, `node_modules`, `dist` or long logs into context. Don't read personal folders (`private-data/`, `local-exports/`) unless the maintainer asks you to.

## Engineering
- Keep the plain JS + Vite + MapLibre architecture. Don't add a framework, a backend, a cloud database or a paid API without the maintainer's approval, and ask before adding a dependency.
- Source and feature identity, geometry, original properties, attribution and unmapped rows survive import and export. Never fabricate coordinates. Imported data is untrusted: render it as text, validate it, never execute it.
- The assistant bridge keeps its containment: no built-in tools for Claude, read-only data tools, row-bound location lookups, and changes only through a reviewed Studio draft. See [SECURITY.md](SECURITY.md).
- Add regression tests for changed behaviour. Check desktop and mobile for UI changes. UI strings, code and docs are in English.
- No personal data in commits. No license or publication changes without the maintainer's approval.

## Done
- Run `npm run agent:verify -- quick` and the focused browser tests. Run the full suite (`npm run agent:verify -- full`) for changes to state, import or rendering. Report exact results, and never count tests you did not run as passing.
- Update `docs/dev/STATE.md` (under 120 lines) and `docs/dev/queue.json` in the same checkpoint. Commit only scoped, reviewed changes, and only when asked; never push unless asked.
