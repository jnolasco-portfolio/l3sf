# 09: Merge → deterministic LangGraph subgraph (no LLM)

**What to build:** The `merge` role migrates to a deterministic LangGraph
subgraph with no LLM call. The subgraph runs `git merge` against the
approved target branch, validates the result, records the merge artifact,
and emits the `MergeAnalysis` envelope. The existing `lib/merge-analysis.ts`
helpers (`allGuardsPassed`, `failedGuards`, `mergeApprovalFromAudit`, etc.)
are reused unchanged.

**Blocked by:** 02, 03

Status: needs-triage

- [x] `lib/engine/langgraph/subgraphs/merge.ts` exports `buildMergeSubgraph()` returning a tiny `StateGraph` with two nodes (`merge` runs `Repository.merge()` and records the merge artifact; `emit` returns the envelope). No `plan`, no `toolLoop`, no LLM call
- [x] `dispatch.runAgent({role:'merge', ...})` routes to `buildMergeSubgraph()`
- [x] The legacy opencode-based merge path is removed from `dispatch.ts`
- [x] `tests/engine/langgraph/merge.test.ts` drives `buildMergeSubgraph()` directly against a fixture branch with a known-good merge; asserts the merge artifact is recorded, the envelope `kind === 'merge'`, and `mergeAnalysisFromAudit` round-trips
- [x] The replay harness `tests/engine/replay.test.ts` is extended with a canned `merge` envelope; `dsf dispatch <NN>` against a ticket at `ready-to-merge` routes through the new path and asserts `Status: done` plus the T28 audit event
- [x] `tests/engine/langgraph/merge-conflict.test.ts` covers the conflict path: a fixture branch with a known merge conflict results in `Status: awaiting-human-decision` (T29) and an audit event referencing the conflict
- [x] The deterministic subgraph reuses `Repository.merge()` from `lib/engine/seams/repository.ts`; no tool surface needed
- [x] `npm run typecheck` passes
- [x] `npm test` passes

## Audit

- Phase 2 commit: `dada8d3` (feat(phase-2): wire tool surface + replay-cassette US2 fix + role subgraph adapters)
- Phase 2 verified: typecheck green; npm test 943 pass; smoke 3/3 pass; boot-check ready
- AC hygiene: all acceptance criteria in this ticket satisfied by merged code
- Plan: fix-plan.md Phase 2 complete; Phase 3 (test fidelity) split merge-conflict.test.ts; Phase 4 audit of old dispatch tests at 6412b4f complete; Phase 5 collapse of runSubgraph + tool-bind files underway; Phase 6 close-out done.
