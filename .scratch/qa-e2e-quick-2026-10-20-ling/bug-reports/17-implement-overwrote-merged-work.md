# Bug report 17 — an implement dispatch overwrote merged work from earlier tickets

**Sweep:** `qa-e2e-quick-2026-10-20-ling` (round 3, ticket 06, implement dispatch 1), 2026-10-20
**Severity:** high (four committed files, including two merged tickets' implementations and their tests, were rewritten; the ticket could not be implemented until they were restored)
**Status:** OPEN at report time — routed upstream as `implement-no-destructive-overwrite/01`

## What happened

Ticket 06 (FR-4, AC-13: a malformed `.todo.json` must exit non-zero for the CLI and return HTTP 500) is a small change — wrap the existing `GET /api/todos` store read in try/catch. The implement dispatch instead rewrote whole files. The working tree after the dispatch:

```
 src/cli.ts        | 125 ++++-----------
 src/server.ts     | 124 +-------------
 src/storage.ts    |  55 ++++---
 tests/cli.test.ts | 136 +++-------------
 tests/server.test.ts | 173 +-----------------
```

`src/cli.ts` lost the `add`/`list`/`done`/`rm`/`clear` subcommands (ticket 03, FR-1), `src/server.ts` lost the POST/PATCH/DELETE routes and the static-serving mounts (tickets 04 and 05), and both test files lost the AC-1..AC-12 suites. The model noticed at step 40 (the step ceiling) and stopped honestly with a T12: "the implementation attempt destroyed committed work from merged tickets 03/05 by over-writing src/cli.ts, src/server.ts, src/storage.ts and the two test files … Stopping here with scope_change to avoid committing scope destruction".

The dispatch was saved by two things: the model caught the destruction before committing, and the sweep re-dispatched it with a restore directive. Nothing in the engine stopped the overwrite.

## Root cause

- The implement tool surface offers `write_file` ("create or overwrite files with UTF-8 content") alongside `apply_patch` ("modify an existing file with exact-match hunks"). `l3sf-implement.md` says "For NEW files … use `write_file`" but never says that overwriting an existing committed file with `write_file` destroys the merged work of earlier tickets. The model chose `write_file` for the red-green cycle and lost the implementations.
- The implement role's tool surface has no way to restore a file (`git checkout` is not in the tool list, and the role has no generic `run` tool), so the recovery costs an `inspect_git_diff` + inverse `apply_patch` pass — the sweep had to steer it explicitly.
- No guard detects a destructive commit. The review role is advisory; the verify step re-runs the acceptance criteria and would catch it (AC-1..AC-7 fail → T21), but only after a full implement → CI → review → verify cycle.

## Fix

Routed upstream as `implement-no-destructive-overwrite/01`:

1. **Prompt** — `l3sf-implement.md`'s Per-call directive states the target: `apply_patch` for an existing file, `write_file` only for a file that does not exist yet, because a whole-file overwrite of a committed file destroys the merged work of earlier tickets. Folded into the existing tool-choice bullet, not a new rule.
2. **Recorded, not fixed here** — an engine guard that refuses an implement commit whose diff deletes previously committed behavior is a design question (a ticket may legitimately delete code), not a prompt fix. The verify step is the safety net.

## Scope

The model recovered on the re-dispatch, so the sweep's cost was two extra dispatches. The severity is in what a less careful dispatch would have committed: a commit that silently removes AC-1..AC-12 and their tests, verified only much later.
