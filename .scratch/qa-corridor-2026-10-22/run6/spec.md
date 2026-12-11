---
spec_version: "v1"
acceptance_criteria_version: "v1"
ticket: ".scratch/todo-app/issues/01-static-assets.md"
created: "2026-10-23"
---

# 01: Static assets for the todo app

## Problem Statement

The `todo-app` repository is greenfield: it has a `public/` UI (`index.html` + `app.js`), a `package.json` with `express@5.3.0` and `zod@4.6.7` as dependencies, a `tsconfig.json` (NodeNext, strict, `tsc --noEmit`), a `build` script and a `node --test`-based `test` script, and **no `src/` yet**. There is no HTTP server, so `GET /health` and the static UI are not reachable. This ticket specifies a small Express 5 server in TypeScript on Node 24 that serves the static UI from `public/`, exposes a `/health` JSON endpoint, and fails closed on missing files and path-traversal attempts. The `app.js` client already `fetch("/api/todos")`, but that API is out of scope for this ticket.

## Proposed Solution

Create `src/server.ts` that builds an Express app, exports it for tests, and starts listening on `PORT` (default `3000`) when run directly. Wire `express.static('public')` to serve `public/` at the site root, register an app-level `404` handler that returns a JSON body, and register an Express error handler that returns `500` JSON and never a stack trace. Serve `public/` with `dotfiles: 'ignore'` so dotfiles resolve to `404` rather than leaking. Add `node --test` suites covering `/health`, static serving with content types, `404` JSON bodies, and traversal containment. _(researched)_

The following recommendations were grounded by the research phase and drive the implementation:

- **Static serving + traversal containment (FR-2/FR-3):** serve `public/` with `express.static('public')`; the underlying `send` module already blocks literal `..` traversal with a `403` via `UP_PATH_REGEXP`, and `express.static` decodes `%2e%2e` before that check — so encoded traversal is covered by the default stack, but assert it in a test. _(researched)_
- **404 JSON body without stack trace (FR-3):** add an app-level `app.use((req, res) => res.status(404).json({ error: 'not found' }))` before any error handler, and register an error handler returning `500` JSON (never a stack trace); do not rely on the default HTML error page. _(researched)_

## Out of Scope

- Any `/api/todos` or other data API (`app.js` fetches it, but it is not part of this ticket).
- Authentication, CORS configuration, or production hardening.
- Database, migrations, or persistence.
- A build step that emits JS — the `build` script stays `tsc --noEmit` (typecheck only); Node 24 runs `.ts` directly.

## User Stories

- As a browser, I can load `GET /` and see the todo UI so that I can use the application.
- As a browser, I can load `GET /app.js` as a module so that the UI can run.
- As an operator, I can `GET /health` and receive `{"status":"ok"}` so that I can probe liveness.
- As a tester, I can request a missing file and get a `404` JSON body (not a stack trace) so that I confirm the server fails closed.
- As a tester, I can attempt path traversal and confirm nothing outside `public/` is served.

## Functional Requirements

- **FR-1 — the server.** `src/server.ts` builds an Express app and exports it for tests, and starts listening on `PORT` (default `3000`) when run directly. `GET /health` returns `200` with the JSON body `{"status":"ok"}`.
- **FR-2 — the static UI.** The server serves `public/` at the site root. `GET /` returns `public/index.html` with a `text/html; charset=utf-8` content type. `GET /app.js` returns `public/app.js` with a JavaScript content type.
- **FR-3 — missing files and containment.** A request for a file that does not exist returns `404` with a JSON body, never a stack trace. A traversal attempt (`/../package.json`, `/%2e%2e/package.json`) never serves a file outside `public/`.

## Non-Functional Requirements

- **Type-safety:** the project stays green under `tsc --noEmit` (`npm run build`) with `strict: true` and NodeNext module resolution.
- **Language/runtime:** TypeScript runs directly on Node 24 via type-stripping; tests may import `.ts` sources.
- **Reliability:** missing files and traversal attempts fail closed (JSON `404`/`403`), never exposing stack traces or filesystem paths.
- **Testability:** the app is exported from `src/server.ts` so the test suite can drive it in-process.

## Testing Strategy

Run the suite with `node --test` (the existing `test` script). Add `tests/*.test.ts` that import the exported app from `src/server.ts` and issue in-process requests against the Express app. Cover: `/health` returns `200` + `{"status":"ok"}`; `GET /` returns `200` with `text/html; charset=utf-8`; `GET /app.js` returns `200` with a JavaScript content type; a missing file returns `404` with a JSON body; `/../package.json` and `/%2e%2e/package.json` do not serve `package.json` (return `403`/`404` and never the file contents).

## Testable Acceptance Criteria

- **AC-1 (FR-1):** `GET /health` returns HTTP `200` and a JSON body equal to `{"status":"ok"}`. _(lifted)_
- **AC-2 (FR-1):** `src/server.ts` exports the built Express app and, when run directly, starts listening on `PORT` (default `3000`). _(lifted)_
- **AC-3 (FR-2):** `GET /` returns HTTP `200` and a `Content-Type` of `text/html; charset=utf-8`. _(lifted)_
- **AC-4 (FR-2):** `GET /app.js` returns HTTP `200` and a JavaScript content type (`application/javascript` or `text/javascript`). _(lifted)_
- **AC-5 (FR-3):** A request for a non-existent file returns HTTP `404` with a JSON body and no stack trace in the response. _(lifted)_
- **AC-6 (FR-3):** `GET /../package.json` and `GET /%2e%2e/package.json` never return the contents of `package.json` (they return `403`/`404`), confirming nothing outside `public/` is served. _(lifted)_

## Edge Cases

- Encoding variants of traversal (`/%2e%2e/`, `/..%2f`, double-encoding) are decoded by `send` before the `UP_PATH_REGEXP` check; they must not escape `public/`.
- Dotfiles inside `public/` (e.g. `/.env`) resolve to `404` under `dotfiles: 'ignore'`, never leaking.
- A request for `public/` as a directory (`GET /`) returns `index.html` via `express.static`'s default index behavior.
- Null bytes in the path return `400` from `send`.
- Concurrent requests do not leak state — the app is a pure function of the request.

## Error-Handling Requirements

- A missing file produces an app-level `404` with a JSON body (e.g. `{"error":"not found"}`), never the default HTML error page.
- Any unhandled error is caught by an Express error handler that returns `500` with a JSON body and **never** a stack trace or raw filesystem path.
- Malformed paths (null bytes) return `400` without a stack trace.

## External Dependencies

- express@5.3.0 (/expressjs/express)
    surface: Path traversal protection and dotfiles handling in `send`: the SendStream blocks `..` sequences with a 403 using the UP_PATH_REGEXP regex (send/index.js). When root is set, relative paths are joined against root; the dotfiles option ('allow'/'deny'/'ignore') is checked per segment, with 'ignore' (default) returning 404. Null bytes return 400. A 404 handler can do content negotiation by Accept header to serve JSON for non-HTML clients.
    source: https://github.com/expressjs/express/blob/master/node_modules/send/index.js
- zod@4.6.7 (/colinhacks/zod)
    surface: z.enum(values) creates an enum schema validating against a fixed set of string values (from array, enum-like object literal, or TS enum). z.string() validates strings with methods .max()/.min()/.length()/.nonempty()/.regex()/.startsWith()/.endsWith()/.includes() and transforms .trim()/.normalize()/.uppercase()/.lowercase().
    source: https://github.com/colinhacks/zod/blob/main/packages/docs/content/api.mdx
- typescript@^5.9.0 (/typescript/typescript)
    surface: unresolved - the research phase resolved the library but the service returned no documentation
- @types/node@^24.0.0 (@types/node)
    surface: unresolved - the research phase resolved the library but the service returned no documentation
- @types/express@^5.0.0 (/types/express)
    surface: unresolved - the research phase resolved the library but the service returned no documentation

## Codebase Anchors

- `public/index.html` — static UI served at site root (FR-2); references `/app.js` as a module.
- `public/app.js` — static JS served at site root (FR-2); fetches `/api/todos` (not in scope for this ticket).
- `tsconfig.json` — TS config: NodeNext module resolution, strict, `tsc --noEmit` build; includes `src/**/*.ts` and `tests/**/*.ts`.
- `package.json` — manifest: `express@5.3.0` + `zod@4.6.7` deps, `@types/*` + `typescript` devDeps, `build`/`test` scripts.

## Data and Migration Considerations

None. This ticket adds a server and serves existing static assets; there is no schema, no database, and no data migration. `zod` is available for future API payload validation but is not exercised by this ticket.

## Security and Privacy Considerations

- Path traversal is the primary risk: `send` blocks literal `..` with a `403` and decodes `%2e%2e` before that check, so traversal cannot escape `public/`. The server must not serve files outside `public/`.
- `dotfiles: 'ignore'` prevents leaking dotfiles as `403`/contents.
- Error responses must not leak stack traces, absolute paths, or internals (no server-side debug output in HTTP responses).
- No user-supplied personal data is collected or stored in this ticket, so no privacy surface exists yet.

## Observability Requirements

None required beyond the `/health` liveness endpoint for this ticket. A future iteration may add structured logging, but no metrics or tracing are in scope now.

## Rollback Considerations

This is greenfield with no production traffic; a rollback is a git revert of the `src/` addition. Because the `build` script stays `tsc --noEmit` and Node 24 runs `.ts` directly, there is no build-artifact cache to invalidate.

## Applicable ADRs

- ADR-0014 (Refine output formats) — AC provenance markers on the criteria.
- ADR-0015 (Spec elements) — the 18-section template is fully populated.
- ADR-0016 (Acceptance criteria format) — every functional requirement has a criterion.
- ADR-0017 (Research phase sub-skill) — the `l3sf-research` artifact grounds the external-dependency surfaces and implementation recommendations.
- ADR-0018 (Thin ticket / source pointer) — this ticket is a substantive request body (no `**Source:**` parent); the spec is lifted from the request body, not a thin ticket.
- ADR-0019 (Spec changelog) — versioning of `spec_version` / `acceptance_criteria_version`.
- ADR-0020 (Spec metadata and validation) — frontmatter versions and `refine_analysis` elements.

## Open Questions

- Should `GET /app.js` accept both `application/javascript` and `text/javascript` as a valid JavaScript content type, or must the implementation pick one? (Answered above: either is acceptable for AC-4.)
- Do we want a `Content-Type` charset on `/app.js` (e.g. `application/javascript; charset=utf-8`)? Not required by FR-2; left to implementation.
