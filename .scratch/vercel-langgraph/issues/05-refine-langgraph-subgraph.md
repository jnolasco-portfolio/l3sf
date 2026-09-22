# 05: Refine → LangGraph subgraph

**What to build:** The `refine` role migrates end-to-end. The Refine
subgraph produces a durable spec sidecar file (`<ticket>.spec.md`) and
emits the `RefineAnalysis` envelope. `dsf dispatch <NN>` against a ticket
at `ready-to-spec` routes through the new path; the existing replay
harness exercises the new path against canned envelopes.

**Blocked by:** 02, 03

Status: needs-triage

- [ ] `lib/engine/langgraph/subgraphs/refine.ts` exports `buildRefineSubgraph()` with `RefineSubgraphState` (Zod), the same skeleton as triage, and a `writeSpecSidecar` tool backed by the `Workspace` interface (writes the spec file under the ticket's directory)
- [ ] `dispatch.runAgent({role:'refine', ...})` routes to `buildRefineSubgraph()`
- [ ] The legacy opencode-based refine path is removed from `dispatch.ts`
- [ ] `tests/engine/langgraph/refine.test.ts` drives `buildRefineSubgraph()` directly with a fixture ticket and asserts: the spec sidecar file is created at the expected path, the spec body matches `RefineAnalysisSchema.specification`, and the envelope `kind === 'refine'`
- [ ] The replay harness `tests/engine/replay.test.ts` is extended with a canned `refine` envelope; `dsf dispatch <NN>` drives the new path end-to-end and asserts `Status: spec-awaiting-human` plus the audit event for T06
- [ ] All existing dispatch tests still pass; the spec-validation logic in `lib/orchestrator-decide.ts` (which already consumes `RefineAnalysis`) is unchanged
- [ ] The repair node handles `missingSpecElements` feedback: if the emitted envelope is missing required spec elements, the repair loop injects the missing list and retries
- [ ] `npm run typecheck` passes
- [ ] `npm test` passes

## Audit
