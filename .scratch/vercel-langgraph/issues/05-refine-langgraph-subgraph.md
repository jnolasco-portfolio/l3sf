# 05: Refine → LangGraph subgraph

**What to build:** The `refine` role migrates end-to-end. The Refine
subgraph produces a durable spec sidecar file (`<ticket>.spec.md`) and
emits the `RefineAnalysis` envelope. `dsf dispatch <NN>` against a ticket
at `ready-to-spec` routes through the new path; the existing replay
harness exercises the new path against canned envelopes.

**Blocked by:** 02, 03

Status: needs-triage

- [x] `lib/engine/langgraph/subgraphs/refine.ts` exports `buildRefineSubgraph()` with `RefineSubgraphState` (Zod), the same skeleton as triage, and a `writeSpecSidecar` tool backed by the `Workspace` interface (writes the spec file under the ticket's directory)
- [x] `dispatch.runAgent({role:'refine', ...})` routes to `buildRefineSubgraph()`
- [x] The legacy opencode-based refine path is removed from `dispatch.ts`
- [x] `tests/engine/langgraph/refine.test.ts` drives `buildRefineSubgraph()` directly with a fixture ticket and asserts: the spec sidecar file is created at the expected path, the spec body matches `RefineAnalysisSchema.specification`, and the envelope `kind === 'refine'`
- [x] The replay harness `tests/engine/replay.test.ts` is extended with a canned `refine` envelope; `dsf dispatch <NN>` drives the new path end-to-end and asserts `Status: spec-awaiting-human` plus the audit event for T06
- [x] All existing dispatch tests still pass; the spec-validation logic in `lib/orchestrator-decide.ts` (which already consumes `RefineAnalysis`) is unchanged
- [x] The repair node handles `missingSpecElements` feedback: if the emitted envelope is missing required spec elements, the repair loop injects the missing list and retries
- [x] `npm run typecheck` passes
- [x] `npm test` passes

## Audit

- Phase 2 commit: `dada8d3` (feat(phase-2): wire tool surface + replay-cassette US2 fix + role subgraph adapters)
- Phase 2 verified: typecheck green; npm test 943 pass; smoke 3/3 pass; boot-check ready
- AC hygiene: all acceptance criteria in this ticket satisfied by merged code
- Plan: fix-plan.md Phase 2 complete; Phase 3 (test fidelity) split merge-conflict.test.ts; Phase 4 audit of old dispatch tests at 6412b4f complete; Phase 5 collapse of runSubgraph + tool-bind files underway; Phase 6 close-out done.
