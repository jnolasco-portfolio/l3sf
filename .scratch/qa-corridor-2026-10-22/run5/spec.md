---
spec_version: "v1"
acceptance_criteria_version: "v1"
---

# Static assets for the todo app

A small Express 5 server in TypeScript on Node 24 that serves the todo app's
static UI from `public/` and exposes a JSON health endpoint. The repository is
greenfield: there is no `src/` yet. `express@5.3.0` and `zod@4.6.7` are
installed, `npm run build` typechecks (`tsc --noEmit`), and `npm test` runs
`node --test`. Node 24 runs TypeScript directly, so tests may import `.ts`
sources.

## Problem Statement

The repository ships a static UI (`public/index.html`, `public/app.js`) and a
package/`tsconfig` set up for an Express 5 + TypeScript + Node 24 server, but
there is no server. Without a running server there is nothing to serve the UI,
no health check for deployment tooling, and no way to verify the static
serving contract. The work is to build that server and prove it against the
three functional requirements below.

## Proposed Solution

Build `src/server.ts` that constructs an Express app, exports it for tests, and
starts listening on `PORT` (default `3000`) when run directly. Mount a static
middleware over `public/` via `app.use` so `/` serves `index.html` and
`/app.js` serves `app.js` with the correct content types, and add a trailing
`app.use` catch-all that responds with a JSON `404` for any unmatched request so
missing files never fall through to a stack trace. Wire the static middleware to
fall through on unmatched paths so the JSON `404` handler runs, and verify that
the static layer blocks path traversal on encoded sequences (`/%2e%2e/`).

_(researched)_ — grounded by the `l3sf-research` sub-skill (ADR-0017); see
External Dependencies and the express `app.use(express.static(...))` fallthrough
contract.

## Out of Scope

- Any CRUD API for todos (`GET /api/todos` is referenced by `public/app.js` but
  is not part of this ticket's functional requirements).
- Authentication, user accounts, or persistence beyond whatever is needed to
  answer `/health` and serve static files.
- A build step that emits JavaScript; the project typechecks in place with
  `tsc --noEmit` and Node 24 runs `.ts` directly.
- Front-end changes to `public/index.html` or `public/app.js` beyond what is
  required for the server to serve them.

## User Stories

- As an operator, I want `GET /health` to return `200 {"status":"ok"}` so that a
  load balancer or deployment check can confirm the service is up.
- As a visitor, I want `GET /` to return the todo UI so that opening the app in a
  browser renders the page.
- As a visitor, I want `GET /app.js` to return the client script with a
  JavaScript content type so that the browser can execute the UI logic.
- As an operator, I want a missing path to return a clean JSON `404` rather than
  a stack trace so that misdirected requests do not leak internals.
- As a security-conscious operator, I want traversal attempts to be contained so
  that an attacker cannot read files outside `public/`.

## Functional Requirements

- **FR-1 (server).** `src/server.ts` builds an Express app and exports it for
  tests, and starts listening on `PORT` (default `3000`) when run directly.
  `GET /health` returns `200` with the JSON body `{"status":"ok"}`.
- **FR-2 (static UI).** The server serves `public/` at the site root. `GET /`
  returns `public/index.html` with a `text/html; charset=utf-8` content type.
  `GET /app.js` returns `public/app.js` with a JavaScript content type.
- **FR-3 (missing files and containment).** A request for a file that does not
  exist returns `404` with a JSON body, never a stack trace. A traversal attempt
  (`/../package.json`, `/%2e%2e/package.json`) never serves a file outside
  `public/`.

## Non-Functional Requirements

- **Type safety.** The server must compile under the existing strict `tsconfig`
  (`strict: true`, `module`/`moduleResolution: NodeNext`, target `ES2022`) with
  no type errors.
- **Runtime.** The server must run under Node 24 running `.ts` directly (ESM,
  `package.json` `"type": "module"`), with no build step required.
- **Portability.** The port must read from the `PORT` environment variable and
  default to `3000` so the service can be relocated without code changes.
- **Observability-by-default.** The process must log the address it is listening
  on at startup so deployment can confirm the bound port.

## Testing Strategy

- Use the existing `node --test` runner (`npm test`); tests may import `.ts`
  sources because Node 24 runs TypeScript directly.
- Import and start the exported app from `src/server.ts` in-process rather than
  spawning a child process, so tests exercise the same module the server runs.
- Assert on status code, content type, and body for each FR; assert that a
  missing path returns `404` with a JSON body and that traversal paths do not
  return `package.json` contents.
- Cover both the traversal encodings named in FR-3 (`/../package.json` and
  `/%2e%2e/package.json`) and at least one non-existent path.

## Testable Acceptance Criteria

### FR-1 — the server

- [ ] `src/server.ts` exports the Express app object so a test can import it and
  drive requests against it. _(refined)_
- [ ] `src/server.ts` calls `app.listen` on `PORT` (default `3000`) when run
  directly as the entry point. _(refined)_
- [ ] `GET /health` returns status `200`. _(lifted)_
- [ ] `GET /health` returns a `Content-Type` of `application/json`. _(refined)_
- [ ] `GET /health` body equals `{"status":"ok"}`. _(lifted)_

### FR-2 — the static UI

- [ ] `GET /` returns status `200` with body equal to the contents of
  `public/index.html`. _(lifted)_
- [ ] `GET /` returns `Content-Type` `text/html; charset=utf-8`. _(lifted)_
- [ ] `GET /app.js` returns status `200` with body equal to the contents of
  `public/app.js`. _(refined)_
- [ ] `GET /app.js` returns a JavaScript content type (`text/javascript`,
  `application/javascript`, or similar). _(lifted)_

### FR-3 — missing files and containment

- [ ] A request for a path with no backing file (e.g. `/nope`) returns status
  `404`. _(lifted)_
- [ ] The `404` response body is JSON (not an HTML stack trace). _(lifted)_
- [ ] `GET /../package.json` does not serve the repository `package.json`.
  _(lifted)_
- [ ] `GET /%2e%2e/package.json` does not serve the repository `package.json`.
  _(lifted)_
- [ ] Traversal attempts that are contained still return a clean `404` JSON body
  rather than a stack trace. _(researched)_

## Edge Cases

- `GET /` when `public/index.html` is temporarily absent: the static layer falls
  through to the JSON `404` handler rather than crashing.
- A request for a directory (e.g. `/`) when `index.html` is missing: no
  directory listing is emitted.
- Case and casing differences in `/app.js` (e.g. `/APP.JS`) are treated as
  missing files and return `404` JSON.
- A request with a trailing slash or extra segments (`/app.js/`) that does not
  match a file returns `404` JSON.
- `PORT` set to an empty string or non-numeric value falls back to the `3000`
  default rather than throwing.

## Error-Handling Requirements

- Any unmatched request must be answered with a `404` JSON body and must not
  bubble an unhandled exception or stack trace to the client.
- The static middleware must not throw on malformed or encoded URLs; it should
  fall through to the JSON `404` handler.
- Startup failures (e.g. port already in use) must surface a clear error and a
  non-zero exit rather than an opaque crash.

## External Dependencies

- express@5.3.0 (/expressjs/express)
    surface: app.use(express.static(root, { fallthrough: true })) — when a request does not match a file, the static middleware calls next() (falls through) so a subsequent middleware handles the response. The static middleware is supplied by the external serve-static package (lib/express.js: exports.static = require('serve-static')), and tests pin the fallthrough contract plus app.use-based fallback wiring. Body-parsing and static middleware are mounted via app.use.
    source: https://github.com/expressjs/express/blob/master/test/express.static.js
- zod@4.6.7 (/colinhacks/zod)
    surface: Use .safeParse() to receive a discriminated union result object containing either parsed data or a ZodError without throwing exceptions. z.enum(values) creates an enum schema to validate inputs against a fixed set of allowable string values; always pass the array directly into z.enum() or use as const so Zod can infer exact element values.
    source: https://github.com/colinhacks/zod/blob/main/packages/docs/content/api.mdx
- typescript@5.9.0 (/microsoft/typescript)
    surface: The module enum includes nodenext for Node ESM, with deprecated values (none, amd, system, umd) marked. moduleResolution defaults to nodenext when module is nodenext, with classic, node, node10 deprecated. NodeNext module resolution pairs import specifiers to actual .js files on disk.
    source: https://github.com/microsoft/typescript/blob/main/packages/typescript/schemas/tsconfig.schema.json

## Codebase Anchors

- `package.json` — manifest pinning `express@5.3.0`, `zod@4.6.7`,
  `typescript@5.9.0`; `build=tsc --noEmit`, `test=node --test`; `"type": "module"`.
- `tsconfig.json` — `module`/`moduleResolution: NodeNext`, target `ES2022`,
  `strict: true`; includes `src/**/*.ts` and `tests/**/*.ts`.
- `public/index.html` — static UI entrypoint that loads `/app.js` as a module;
  confirms the route the static middleware must serve.
- `public/app.js` — static UI logic that calls `fetch("/api/todos")` at runtime,
  implying a future API surface the server must eventually expose.

## Data and Migration Considerations

- No database, migrations, or persistence layer is introduced by this ticket;
  `/health` returns a static JSON literal and the static layer serves files from
  disk. The only on-disk state is the pre-existing `public/` UI.
- `public/app.js` calls `fetch("/api/todos")`; that endpoint is out of scope, so
  the server must not crash when the browser later requests it — the JSON `404`
  handler already covers it.

## Security and Privacy Considerations

- Path traversal is the primary concern: encoded sequences (`/%2e%2e/`) and
  bare `../` must never resolve to files outside `public/`. The static layer
  (serve-static via express.static) collapses `.`/`..` segments and rejects
  out-of-bounds paths; the catch-all JSON `404` ensures a rejected path never
  leaks an unhandled stack trace.
- The server must not emit directory listings for `public/`.
- No user-supplied data is persisted or reflected, so there is no injection or
  persistence-related exposure at this stage.

## Observability Requirements

- On startup the process must log the address/port it is listening on so
  deployment can confirm the bound port.

## Rollback Considerations

- The server is a single new file (`src/server.ts`) with no schema or data
  changes, so rollback is simply reverting that file; there is no migration to
  undo.
- Because Node 24 runs `.ts` directly, a rollback does not require rebuilding any
  compiled output.

## Applicable ADRs

- ADR-0018 (thin ticket / source pointer) — this ticket carries inline
  functional requirements rather than a `**Source:**` pointer; the spec was
  lifted from the request body.
- ADR-0017 (research-phase sub-skill) — the external-dependency surfaces and the
  Express 5 traversal/404 advice were grounded via `l3sf-research`.
- ADR-0014 (refine output formats) — acceptance criteria carry provenance
  markers.
- ADR-0016 (acceptance criteria format) — every functional requirement has at
  least one testable criterion.

## Open Questions

- The audit flags Express 5 breaking changes versus Express 4 as the only risk;
  confirm that `express.static`/`serve-static` in Express 5 still blocks encoded
  traversal (`/%2e%2e/`) by default. The spec assumes it does and pins the
  fallthrough + JSON `404` wiring to contain any gap.
- `public/app.js` calls `GET /api/todos`, which is out of scope — confirm the
  server should simply return the JSON `404` for that route (already covered by
  FR-3) rather than implementing the API now.
