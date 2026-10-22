---
spec_version: v1
acceptance_criteria_version: v1
ticket: .scratch/todo-app/issues/01-static-assets.md
---

# 01: Static assets for the todo app

A greenfield Express 5 server in TypeScript on Node 24 that serves the todo
app's static UI from `public/` and exposes a `GET /health` JSON endpoint. The
repository currently has no `src/`; `express@5.3.0` and `zod@4.6.7` are
installed, `npm run build` typechecks, and `npm test` runs `node --test
tests/`. Node 24 runs TypeScript directly, so tests may import `.ts` sources.

## Problem Statement

The todo app has a static UI (`public/index.html` + `public/app.js`) but no
server to serve it or to report health. There is no `src/` directory yet. We
need a small Express 5 server that serves `public/`, answers `GET /health`
with `{"status":"ok"}`, serves `public/index.html` and `public/app.js` with the
correct content types, returns JSON `404`s for missing files, and never serves a
file outside `public/` on a traversal attempt. `zod` is installed but is **not**
required by this ticket.

## Proposed Solution

Add `src/server.ts` that builds an Express app, exports it for tests, and
listens on `PORT` (default `3000`) when run directly. Serve `public/` at the
site root with `express.static`, returning `index.html` at `/` and
`app.js` at `/app.js`. Place `express.static` before a catch-all JSON 404
handler so missing files fall through to a JSON body. Rely on `express`'s
`send` machinery for traversal protection rather than hand-rolling filesystem
resolution — `send` decodes `%2e%2e` and rejects `..` with a `403` (via its
`UP_PATH_REGEXP`) before any filesystem access, and dotfiles default to a
`404`. Keep the file ESM-valid under the existing `strict` + `NodeNext`
`tsconfig.json` (`import express from "express";` and `import.meta.url` for the
direct-run guard). Tests import `.ts` directly via Node 24's native TS support
and exercise the app over HTTP. _(researched)_

## Out of Scope

- Any `/api/todos` implementation. `public/app.js` calls `fetch("/api/todos")`,
  but that API is out of scope for this ticket; the static server need not
  implement it.
- Schema validation with `zod` (installed, not required here).
- Authentication, CORS configuration, or production hardening.
- Build output / bundling — `npm run build` stays a typecheck (`tsc --noEmit`).

## User Stories

- As a browser, I load `/` and see the todo page so that I can use the app.
- As a browser, I load `/app.js` as a module so that the page can fetch data.
- As an operator, I poll `GET /health` so that I know the process is up.
- As a tester, I import the exported Express app directly so that I can test it
  without opening a network port.

## Functional Requirements

- **FR-1** `src/server.ts` builds an Express app, exports it for tests, and
  listens on `PORT` (default `3000`) when run directly. `GET /health` returns
  `200` with JSON body `{"status":"ok"}`.
- **FR-2** The server serves `public/` at the site root. `GET /` returns
  `public/index.html` with a `text/html; charset=utf-8` content type.
  `GET /app.js` returns `public/app.js` with a JavaScript content type.
- **FR-3** A request for a file that does not exist returns `404` with a JSON
  body, never a stack trace. A traversal attempt (`/../package.json`,
  `/%2e%2e/package.json`) never serves a file outside `public/`.
_(lifted)_

## Non-Functional Requirements

- **Correctness:** Content types match what `public/index.html` and
  `public/app.js` expect (`text/html; charset=utf-8` and a JavaScript type).
- **Type-safety:** `src/server.ts` typechecks cleanly under the existing
  `strict` + `NodeNext` `tsconfig.json` (`npm run build` passes).
- **Portability:** The server reads `PORT` from the environment with a default
  of `3000`, so it runs unchanged in any Node 24 environment.
- **No new runtime dependencies:** Express and zod are already installed; this
  ticket adds none.
_(lifted)_

## Testing Strategy

- Import the exported Express app directly (no build step) and drive it over
  HTTP with Node 24's built-in `fetch` against `node --test` in `tests/`.
- Cover `GET /health` (200 + JSON body), `GET /` (200 + `text/html;
  charset=utf-8`), and `GET /app.js` (200 + JavaScript content type).
- Cover the FR-3 paths: a missing file returns `404` with a JSON body and no
  stack trace, and traversal attempts do not escape `public/`. Exercise
  traversal via real HTTP and assert the body never contains `package.json`
  contents.
- `npm run build` (typecheck) and `npm test` (`node --test tests/`) are the two
  gates; tests import `.ts` directly so no compile step is required.
_(researched)_

## Testable Acceptance Criteria

- [ ] `GET /health` returns `200` and a JSON body equal to `{"status":"ok"}`. _(lifted)_
- [ ] Running the server with no `PORT` env var listens on `3000`; with `PORT` set it listens there. _(lifted)_
- [ ] `src/server.ts` exports the Express app so tests can import it. _(lifted)_
- [ ] `GET /` returns `200` with content type `text/html; charset=utf-8`. _(lifted)_
- [ ] `GET /app.js` returns `200` with content type `text/javascript`. _(lifted)_
- [ ] A request for a nonexistent file returns `404` with a JSON body and no stack trace. _(lifted)_
- [ ] `GET /../package.json` and `GET /%2e%2e/package.json` never serve a file outside `public/`. _(lifted)_
- [ ] `npm run build` (tsc --noEmit) passes under the existing strict + NodeNext tsconfig. _(lifted)_

## Edge Cases

- A traversal attempt is decoded before validation, so `/%2e%2e/package.json`
  (URL-encoded `..`) is treated the same as `/../package.json` and contained.
- `GET /` with `express.static` serves the directory index (`index.html`)
  without requiring an explicit path.
- A missing dotfile (e.g. `/.env`) defaults to `404` rather than being served.
- A request for `public/` itself resolves to the directory index.
- A URL containing a null byte returns `400` rather than being served.

## Error-Handling Requirements

- Missing files return a `404` with a JSON body (not HTML) and never a stack
  trace; `express.static` falls through to `next()` on unmatched URLs so a
  catch-all JSON 404 handler runs.
- Traversal attempts are contained by the serving layer and never expose a file
  outside `public/`; `send` returns `403` for `..` before filesystem access.
_(researched)_

## External Dependencies

- express@5.3.0 (/expressjs/express) — send.pipe() blocks path traversal (`..` sequences) with a 403 using UP_PATH_REGEXP. It decodes the path before validation; when `root` is set it normalizes against `.` and tests UP_PATH_REGEXP. dotfiles option defaults to 'ignore' (404). Null bytes return 400.
- express@5.3.0 (/expressjs/express) — express.static falls through to next() when a URL does not match a file, enabling an app.use() fallback (e.g. a JSON 404 handler).
- mime-types (via express serve-static) (/jshttp/mime-types) — mime.types.js resolves to 'text/javascript' and mime.types.html to 'text/html'.
- zod@4.6.7 (unresolved) — installed but NOT required by this ticket; no schema validation in scope.
- @types/express, @types/node, typescript (unresolved) — dev/typecheck only.
- Node 24 (unresolved) — native .ts import for tests, built-in fetch, node:test.
_(researched)_

## Codebase Anchors

- `src/server.ts` — new; Express app + listen guard (does not exist yet).
- `public/index.html` — static UI; loads `/app.js` and fetches `/api/todos`
  (API out of scope).
- `public/app.js` — static UI entry (ESM module).
- `package.json` — `npm run build` = `tsc --noEmit`, `npm test` = `node --test
  tests/`; ESM (`"type": "module"`); deps `express@5.3.0`, `zod@4.6.7`.
- `tsconfig.json` — `strict` + `NodeNext`, `include` `src/**/*.ts` and
  `tests/**/*.ts`.
_(researched)_

## Data and Migration Considerations

None. This ticket adds no database, no data model, and no migration; `zod` is
installed but no schema is defined. The static server is stateless.

## Security and Privacy Considerations

- Path traversal containment is a hard requirement: traversal attempts must
  never serve a file outside `public/`. Rely on `express.static`'s `send`
  traversal protection rather than hand-rolling filesystem resolution.
- `404` responses carry a JSON body, not a stack trace, so no internal paths or
  implementation details leak to clients.
- No user data is processed, so no additional privacy considerations apply.

## Observability Requirements

- The `GET /health` endpoint provides a minimal liveness signal for process
  health checks. No further logging or metrics are in scope.

## Rollback Considerations

- The change is a single new `src/server.ts` file plus existing static assets;
  removing it restores the previous (no-server) state. No data or migration is
  affected.

## Applicable ADRs

- ADR-0017 (research phase sub-skill): external dependency grounding via
  context7 — `express.static`/`send` traversal protection verified against the
  `send` source rather than asserted.
- ADR-0019 (spec changelog): this is the first version of the spec.
_(researched)_

## Open Questions

- None. The scope is fully specified: `PORT` default, content types, and
  traversal containment are all defined, and `/api/todos` is explicitly out of
  scope.
