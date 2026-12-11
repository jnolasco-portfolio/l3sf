# 06: Implement dispatch ends tool loop without `create_commit`; engine still records T11

**Severity:** High (process-integrity)
**Phase surfaced:** C5 (resumed live chain, `/tmp/qa-todo-app` ticket 12, sweep `qa-e2e-2026-10-16-full-rerun`)
**Date:** 2026-10-17

## Symptom

First implement dispatch for ticket 12 (`ready-to-implement` → propose T11) wrote
the implementation (`store.ts`, `cli.ts`, `package.json`, `tests/`) into the
working tree, asserted "All 7 node --test cases pass" in the T11 reason, and
transitioned T11 → `ready-for-ci` — **without calling `create_commit`**. No
commit existed:

```
$ git log           # after T11
3cd4525 docs(todo-app): bridge-authored durable spec + 12 tickets
```

The code stayed untracked. T11 means "Implementation committed"; the recorded
event nonetheless carried a SHA-shaped reference `3cd4525…` — the pre-existing
spec commit, not a new commit. The Review dispatch then evaluated `3cd4525`
(its diff vs parent is only ticket-status/audit writes) and correctly returned
`changes_requested`. The review's verdict was faithful; the acceptance was not.

## Expected

Either the tool loop refuses to end without a `create_commit` call, or the
engine rejects a T11 proposal whose `commit_sha` does not resolve to a **new**
commit (HEAD must move past the spawn-time commit). The implement prompt
(`lib/engine/langgraph/prompts/l3sf-implement.md`) states the Orchestrator
verifies the SHA is SHA-shaped; nothing currently enforces that the SHA was
produced by this turn.

## Actual

* The typed tool loop's budget/commit accounting (`commit_calls=0`) surfaces in
  the loop-end log (bug-05 fix) but does not reject the envelope.
* The engine accepted the transition. No typed error, no rejection, no
  corrective re-dispatch.

## Root cause

1. Stop conditions: the loop early-exits only when commit calls are observed;
   a model-complete finish with 0 commit calls runs through to envelope
   acceptance.
2. Envelope validation checks SHA *shape*, not SHA *newness* — a stale pin of
   the parent/ancestor passes.

## Related

* bug 05 (budget exhaustion misreporting) — same accounting surface in
  `lib/engine/langgraph/typed-tool-loop.ts`.
* bug 07 (review pins the stale commit) and bug 08 (implement performs a
  destructive reset to satisfy the stale review frame) — downstream of this
  root cause; filed separately because each survives this bug's fix.
