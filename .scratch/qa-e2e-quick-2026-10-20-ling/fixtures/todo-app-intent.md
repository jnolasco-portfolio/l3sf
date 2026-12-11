# Todo service

## Problem Statement

The QA target repo needs a todo application to exercise the L3SF engine's spec-workflow and implement corridors: a todo list with a CLI, an HTTP API, and a small browser UI, persisted to JSON in the working directory.

## Proposed Solution

A Node.js CLI (`src/cli.ts`) plus an Express v5 HTTP server (`src/server.ts`) with a zod v4-validated shared store (`src/todos.ts`, `src/storage.ts`), JSON persistence to `./.todo.json`, and served static assets (`public/`).

## Out of Scope

Auth, billing, multi-tenant, persistent daemons, SPA frameworks, browser automation.

## User Stories

- As a CLI user, I want to add, list, complete, remove, and clear todos so I can manage my list from the terminal.
- As an HTTP client, I want to read and mutate the same list via REST so other tools can integrate.

## Functional Requirements

- FR-1: CLI with subcommands `add <title>`, `list`, `done <id>`, `rm <id>`, and `clear`, backed by `.todo.json`.
- FR-2: HTTP API on port 3000: `POST /api/todos` (title 1-200 chars, 201), `GET /api/todos` (open before done), `PATCH /api/todos/:id/done` (404 unknown id), `DELETE /api/todos/:id` (404 unknown id), unknown route 404, unsupported method 405.
- FR-3: Express serves static assets at `/` and `/static/app.js`.
- FR-4: A malformed `.todo.json` exits non-zero for the CLI and returns HTTP 500 with zod error details in the response body.
- FR-5: Storage file `.todo.json` when missing is treated as an empty list; contents validated with zod v4.

## Non-Functional Requirements

- NFR-1: the test suite must run with `node --test` and no TypeScript transpile step (Node 24 type-stripping).
- NFR-2: no manual HTTP server orchestration in tests; `buildApp()` must be importable and directly runnable under `node --test` with a per-test temporary storage directory.

## Testing Strategy

- `node --test` with tests at `tests/*.test.ts`, run via `npm test`.
- Tests write the store into per-test temporary directories, never the repo root.

## Testable Acceptance Criteria

- AC-1: CLI `add "buy milk"` creates a todo, prints its id, and persists it to `.todo.json`.
- AC-2: CLI `list` with no todos prints nothing and exits 0.
- AC-3: CLI `list` after two adds prints both, open before done.
- AC-4: CLI `done <id>` flips the todo to `[x]` in `.todo.json`.
- AC-5: CLI `rm <id>` removes that todo from `.todo.json`.
- AC-6: CLI `clear` removes all done todos and keeps open ones.
- AC-7: Unknown CLI subcommand or bad args exit non-zero with an error on stderr.
- AC-8: `POST /api/todos` with a valid body returns 201 and the new todo.
- AC-9: `POST /api/todos` with empty or missing title returns 400 with zod error details.
- AC-10: `GET /api/todos` returns `{ "todos": [...] }` ordered open before done.
- AC-11: `PATCH /api/todos/:id/done` flips done to true; 404 for unknown id.
- AC-12: `DELETE /api/todos/:id` removes the todo; 404 for unknown id.
- AC-13: Reading a malformed `.todo.json` exits non-zero for the CLI and returns HTTP 500 with zod error details in the response body.

## Edge Cases

- Missing `.todo.json` is an empty list, no error.
- Duplicate ids impossible; ids are uuid v4.
- Unknown HTTP route 404; known route with unsupported method 405.

## Error-Handling Requirements

- CLI errors exit non-zero with messages on stderr.
- HTTP validation errors return 400 with zod details; storage errors 500 with zod details.

## External Dependencies

- express@v5 (HTTP layer, JSON body parser, routing, status codes, static serving)
- zod@v4 (runtime validation for request/response and on-disk schemas)
- node:test (built-in test runner)

## Codebase Anchors

- src/cli.ts
- src/server.ts
- src/todos.ts
- src/storage.ts
- tests/cli.test.ts
- tests/server.test.ts
- public/app.js

## Data and Migration Considerations

- None: `.todo.json` is the only artifact and has no prior format to migrate.

## Security and Privacy Considerations

- No secrets in `.todo.json`; HTTP bodies validated before persistence; no shell interpolation of todo titles.

## Observability Requirements

- CLI errors on stderr; HTTP errors carry zod details in the response body.

## Rollback Considerations

- The application is stateless beyond `.todo.json`; rolling back means deleting the file.

## Applicable ADRs

- None apply to this QA-contract repo.

## Open Questions

- None.
