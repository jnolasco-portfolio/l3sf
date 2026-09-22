# 09: Merge → deterministic LangGraph subgraph (no LLM)

**What to build:** The `merge` role migrates to a deterministic LangGraph
subgraph with no LLM call. The subgraph runs `git merge` against the
approved target branch, validates the result, records the merge artifact,
and emits the `MergeAnalysis` envelope. The existing `lib/merge-analysis.ts`
helpers (`allGuardsPassed`, `failedGuards`, `mergeApprovalFromAudit`, etc.)
are reused unchanged.

**Blocked by:** 02, 03

Status: needs-triage

- [ ] `lib/engine/langgraph/subgraphs/merge.ts` exports `buildMergeSubgraph()` returning a tiny `StateGraph` with two nodes (`merge` runs `Repository.merge()` and records the merge artifact; `emit` returns the envelope). No `plan`, no `toolLoop`, no LLM call
- [ ] `dispatch.runAgent({role:'merge', ...})` routes to `buildMergeSubgraph()`
- [ ] The legacy opencode-based merge path is removed from `dispatch.ts`
- [ ] `tests/engine/langgraph/merge.test.ts` drives `buildMergeSubgraph()` directly against a fixture branch with a known-good merge; asserts the merge artifact is recorded, the envelope `kind === 'merge'`, and `mergeAnalysisFromAudit` round-trips
- [ ] The replay harness `tests/engine/replay.test.ts` is extended with a canned `merge` envelope; `dsf dispatch <NN>` against a ticket at `ready-to-merge` routes through the new path and asserts `Status: done` plus the T28 audit event
- [ ] `tests/engine/langgraph/merge-conflict.test.ts` covers the conflict path: a fixture branch with a known merge conflict results in `Status: awaiting-human-decision` (T29) and an audit event referencing the conflict
- [ ] The deterministic subgraph reuses `Repository.merge()` from `lib/engine/seams/repository.ts`; no tool surface needed
- [ ] `npm run typecheck` passes
- [ ] `npm test` passes

## Audit
