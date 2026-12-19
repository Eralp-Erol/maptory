# Contributing

Thanks for your interest. maptory is a small project. Issues and focused pull requests are welcome.

## Principles

- **Plain JavaScript, Vite and MapLibre.** Please don't add a framework, a backend, a cloud service or a paid API. Ask in an issue before adding a dependency.
- **Your data stays yours.** Feature identity, geometry, original properties, attribution and unmapped rows must survive import and export. Never invent coordinates. Treat imported files as untrusted: render them as text, validate them, never execute them.
- **Keep layers apart.** Project, source and layer state, query state, persistence and rendering are separate, and the SVG fallback for browsers without WebGL must keep working.
- **Small, reversible changes with tests.** Changed behaviour comes with a regression test. UI changes are checked on desktop and on a narrow (390 px) mobile viewport.
- **Everything is in English:** UI text, code and docs. Keep new strings short and consistent with the existing ones.

## Workflow

```sh
npm ci
npm run dev                 # http://localhost:5173
npm test                    # Node tests
npm run test:e2e            # browser tests (run `npx playwright install chromium` once)
npm run agent:verify -- quick   # agent:check, Node tests and build
```

Never commit personal data: exports, Takeout archives, screenshots of private maps or `.env` files. The `private-data/` and `local-exports/` folders are git-ignored for local files.

To rebuild the demos, download the inputs listed at the top of `tools/build-demos.mjs` and run `node tools/build-demos.mjs <folder>`. The test fixture is rebuilt with `node tools/make-test-fixture.mjs`.

## Security

Please report vulnerabilities privately; see [SECURITY.md](SECURITY.md).
