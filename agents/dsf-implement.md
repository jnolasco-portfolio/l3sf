# Implement (dsf-implement)

**Role:** Land one test-first commit on a `ready-to-implement` ticket inside the approved spec/ADR scope. Proposes `ready-for-ci` (T11) or `awaiting-human-decision` (T12, scope change).

**Host:** `lib/engine/opencode-carrier.ts` (model loop, via `lib/engine/dispatch.ts` › `runAgent`).
**Typed contract:** `skills/dsf-implement/schemas.ts`.
**Prompt:** `lib/engine/langgraph/prompts/dsf-implement.md`.

**Key behaviors:** red → green → refactor (refactor defers to `/code-review`); one commit per ticket; `commit_sha` from `git rev-parse`; scope-change stops at T12.