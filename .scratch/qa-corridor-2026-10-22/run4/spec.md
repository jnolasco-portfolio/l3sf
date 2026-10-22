---
spec_version: v1
acceptance_criteria_version: v1
---

# 01: Static assets for the todo app

## Problem Statement

The `todo-app` is a greenfield TypeScript project on Node 24 with no `src/` yet.
The static UI already exists in `public/` (`index.html` references a `/app.js`
module script and a `/api/todos` endpoint), but nothing serves it and no HTTP
server exists. There is no way to load the UI in a browser or to health-check the
service. This ticket builds the smallest possible Express 5 server that serves the
static UI from `public/` and exposes a `/health` endpoint, so the UI can be
reached and the process can be monitored. The ticket is explicitly scoped to the
serving layer only — the todo data API (`/api/todos`) referenced by `app.js` is
not part of this work.

## Proposed Solution

Create `src/server.ts` that:

1. Constructs an Express 5 app and exports it as a named export (`export const app`)
   so tests can import it without binding a port.
2. Mounts `express.static('public', …)` at the site root so `public/index.html`
   is served at `/` and `public/app.js` at `/app.js`.
3. Registers an explicit `404` handler that returns a JSON body (never a stack
   trace) for any unmatched route, and a path-traversal-safe static mount that
   never escapes `public/`.
4. When run directly (`import.meta.url === pathToFileURL(process.argv[1]).href`),
   listens on `PORT` (default `3000`).

Grounding notes (researched): Express 5 routes static files through
`serve-static@2`/`send`, which blocks `..` traversal with a `403` and defaults
dotfiles to `ignore`; set the mount's `charset` explicitly so the `text/html`
response carries `charset=utf-8`; resolve `public/` via `new URL('../public',
import.meta.url)` so the server is cwd-independent; and use explicit `.ts`
extensions in test imports because `tsconfig.json` sets `moduleResolution:
NodeNext`.

_(researched)_

## Out of Scope

- The todo data API (`GET/POST/PUT/DELETE /api/todos`) that `app.js` calls.
- Database, persistence, or a Zod-validated request schema.
- Authentication, CORS, or any server-side rendering.
- Any UI changes beyond serving the existing `public/` assets.
- Process supervision, containerization, or deployment configuration.

## User Stories

- As a browser user, I want to open the app URL and see the Todo page load, so I
  can use the interface.
- As a developer, I want `GET /health` to return `{"status":"ok"}`, so I can
  probe the process in tests and monitoring.
- As a developer, I want static assets served with correct content types, so the
  browser renders the HTML and executes the module script correctly.
- As a security-conscious developer, I want traversal attempts to fail closed and
  never expose files outside `public/`, so the server does not leak project
  files such as `package.json`.

## Functional Requirements

- **FR-1 — the server.** `src/server.ts` builds an Express 5 app and exports it
  for tests, and starts listening on `PORT` (default `3000`) when run directly.
  `GET /health` returns `200` with the JSON body `{"status":"ok"}`.
- **FR-2 — the static UI.** The server serves `public/` at the site root.
  `GET /` returns `public/index.html` with a `text/html; charset=utf-8` content
  type. `GET /app.js` returns `public/app.js` with a JavaScript content type.
- **FR-3 — missing files and containment.** A request for a file that does not
  exist returns `404` with a JSON body, never a stack trace. A traversal attempt
  (`/../package.json`, `/%2e%2e/package.json`) never serves a file outside
  `public/`.

_(lifted)_

## Non-Functional Requirements

- **Build/typecheck:** `npm run build` (`tsc --noEmit`) must pass with the
  existing strict `tsconfig.json` (NodeNext, `strict: true`).
- **Test runner:** `npm test` (`node --test`) must discover and run the test
  suite; tests may import `.ts` sources directly on Node 24.
- **Portability:** the server must resolve `public/` relative to the source file
  (`import.meta.url`), not the current working directory, so it runs from any
  cwd.
- **Determinism:** the `/health` response body is exactly `{"status":"ok"}` with
  a `200` status and a JSON content type.
- **No side effects on import:** importing the module must not bind a socket, so
  tests can import `app` without port conflicts.

_(refined)_

## Testing Strategy

- Use `node --test` (already wired via `npm test`), importing `app` from
  `src/server.ts` and driving it with `supertest`-style requests against the
  exported app, or by calling `app.listen(0)` and issuing HTTP requests in the
  test.
- Cover FR-1 (health), FR-2 (both static content types), and FR-3 (404 JSON body
  and the two named traversal inputs) — every functional requirement must have at
  least one executed case.
- Assert exact status codes, JSON body, and `Content-Type` header values.
- Keep the suite runnable with only the installed dev dependencies
  (`@types/express`, `@types/node`, `typescript`); if a request helper is
  needed, prefer Node's built-in `http` over adding a dependency.

_(researched)_

## Testable Acceptance Criteria

- **[ ]** `src/server.ts` exports the Express app as a named export so a test can
  `import` it without the process binding a port. _(lifted)_
- **[ ]** Running the server with `PORT` unset listens on `3000`; with `PORT`
  set it listens on that port. _(lifted)_
- **[ ]** `GET /health` returns `200` with a JSON body equal to
  `{"status":"ok"}`. _(lifted)_
- **[ ]** `GET /` returns `public/index.html` with a `Content-Type` of
  `text/html; charset=utf-8`. _(lifted)_
- **[ ]** `GET /app.js` returns `public/app.js` with a JavaScript content type
  (`text/javascript` or `application/javascript`). _(lifted)_
- **[ ]** A request for a nonexistent file (e.g. `GET /nope.js`) returns `404`
  with a JSON body and no HTML stack trace. _(lifted)_
- **[ ]** `GET /../package.json` and `GET /%2e%2e/package.json` never return the
  contents of `package.json` (or any file outside `public/`); the response is
  `403`/`404`/`400` with no file contents outside `public/`. _(lifted)_
- **[ ]** `npm run build` passes and `npm test` runs the suite green.
  _(refined)_

_(lifted)_

## Edge Cases

- `GET /` with a trailing or alternate root path; `GET /index.html` directly.
- A directory request under `public/` that has no `index.html`.
- A dotfile request such as `GET /.git/config` — `serve-static@2` defaults
  dotfiles to `ignore`, so this must not leak.
- A null byte in the path (`GET /%00package.json`), which `send` rejects with
  `400`.
- Case/URL-encoding variance in the traversal input (e.g. `%2E%2E`, mixed case).
- Requesting `/app.js` with a query string (`/app.js?v=1`).

_(refined)_

## Error-Handling Requirements

- Unmatched routes return `404` with a JSON body (`{"error":"Not found"}` or
  similar) and never an HTML stack trace or a raw Express error page.
- Path-traversal and null-byte inputs must fail closed with a safe status
  (`400`/`403`/`404`) and a JSON body, never a `500` with a stack trace.
- The server must not throw on import; only a direct run binds the port.
- Any unexpected internal error must be routed to an Express error handler that
  returns a JSON error body (not a stack trace) in a way that does not leak
  internals.

_(refined)_

## External Dependencies

- `express@5.3.0` (/expressjs/express) — static serving, path normalization,
  traversal containment, dotfile handling.
- `express@5.3.0` (/expressjs/express) — Express 5 behavioral changes affecting
  middleware/static behavior.
- `express@5.3.0` (/expressjs/express) — foundational traversal containment and
  dotfile semantics.
- `express@5.3.0` (/expressjs/express) — correct usage of `express.static`/`send`
  with `root`.
- `express@5.3.0` (/expressjs/express) — mounting `express.static` and `404`/
  error handlers.

_(researched)_

## Codebase Anchors

- `src/server.ts` — the Express app factory + direct-run guard; must be created
  (currently absent in the greenfield repo).
- `public/index.html` — static UI served at `/`; references `#todos` and
  `/app.js`.
- `public/app.js` — static module script served at `/app.js`; calls
  `/api/todos` (out of scope).
- `package.json` — ESM (`"type": "module"`); `build` (`tsc --noEmit`) and
  `test` (`node --test`); deps `express@5.3.0`, `zod@4.6.7`.
- `tsconfig.json` — `NodeNext`, `strict`, `noEmit`, `types: [node]`, includes
  `src/**` and `tests/**`; governs explicit import extensions.

_(researched)_

## Data and Migration Considerations

- This ticket introduces no data models, migrations, or persistence, and performs
  no data migration. It only serves existing static files under `public/`.
- `app.js` expects a future `/api/todos` JSON array; that contract is out of
  scope and must not be implemented here, but the static serving must not break
  the existing `public/` files.

_(refined)_

## Security and Privacy Considerations

- Path traversal must fail closed: `..` and URL-encoded (`%2e%2e`) traversal must
  never serve files outside `public/`. Express 5's `serve-static@2`/`send` blocks
  `..` with a `403` and defaults dotfiles to `ignore` — rely on that default and
  do not re-enable `dotfiles: allow`.
- Null-byte paths must be rejected (`400`), not read.
- No user data is collected, stored, or transmitted; there is no personal data
  surface in this ticket.
- Error responses must not leak stack traces or absolute filesystem paths.

_(refined)_

## Observability Requirements

- The server must not print stack traces or internal paths to stdout/stderr for
  the 404/traversal cases covered here.
- A normal startup log line naming the port is acceptable and aids local
  verification; no structured logging is required at this scope.

_(refined)_

## Rollback Considerations

- The change is a single new file (`src/server.ts`) plus serving of existing
  `public/` assets; reverting is deleting `src/server.ts` and restoring the
  previous `package.json`/`tsconfig.json` if touched.
- No database or migration is touched, so there is no data-level rollback.
- If the Express 5 `express.static` default changes are a risk, pin
  `express@5.3.0` (already pinned in `package.json`) rather than allowing a
  minor/patch drift.

_(refined)_

## Applicable ADRs

- No ADRs are present in this repository yet (greenfield). This work should be
  written to conform to the existing project conventions encoded in
  `tsconfig.json` (`NodeNext`, `strict`, ESM) and `package.json` (`node --test`).
- If an ADR governs static serving, server structure, or the test layout once one
  is adopted, this implementation must be brought into compliance before T06
  approval; until then it follows the documented conventions above.

_(refined)_

## Open Questions

- The ticket body says `npm test` runs `node --test tests/`, but
  `package.json`'s `test` script omits the `tests/` path. Confirm whether the
  suite lives under `tests/` (and add the path) or relies on Node 24's test
  discovery — the spec assumes `tests/` and will add it to `package.json` unless
  the human says otherwise.
- Should the `404` JSON body have a fixed shape (e.g. `{"error":"Not found"}`),
  or is any JSON body acceptable?
- Is it acceptable to rely on `serve-static@2`'s default `dotfiles: ignore`, or
  should the spec pin an explicit `{ dotfiles: 'ignore' }` option on the mount?

_(refined)_
