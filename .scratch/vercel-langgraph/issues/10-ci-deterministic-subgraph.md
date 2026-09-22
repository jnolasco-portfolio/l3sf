# 10: CI → deterministic LangGraph subgraph (no LLM)

**What to build:** The `ci` role migrates to a deterministic LangGraph
subgraph with no LLM call. The subgraph runs `lib/ci-runner.ts`'s inline
recipe against the implementation commit, classifies the result via
`lib/ci-classification.ts`, and emits the `ci_analysis` envelope. This
removes the long-standing oddity of using an LLM as a recipe runner for
inline CI. The audit actor for the `ci` role stays `dsf-orchestrator`
(engine-shell concern, ADR-0008).

**Blocked by:** 02, 03

Status: needs-triage

- [ ] `lib/engine/langgraph/subgraphs/ci.ts` exports `buildCiSubgraph()` returning a tiny `StateGraph` with two nodes (`run` invokes `lib/ci-runner.ts`'s recipe against the implementation commit; `classify` calls `lib/ci-classification.ts` to produce the failure classification; `emit` returns the envelope). No `plan`, no `toolLoop`, no LLM call
- [ ] `dispatch.runAgent({role:'ci', ...})` routes to `buildCiSubgraph()`
- [ ] The legacy opencode-based ci path is removed from `dispatch.ts`; `agents/dsf-ci.md` is moved to `agents/.retired/dsf-ci.md` (the file is no longer loaded)
- [ ] `tests/engine/langgraph/ci.test.ts` drives `buildCiSubgraph()` directly against a fixture commit with passing CI; asserts `kind === 'ci'`, the analysis routes T13, and the audit actor is `dsf-orchestrator`
- [ ] `tests/engine/langgraph/ci-failure.test.ts` covers the failing-CI path: a fixture commit with a known failing test results in `Status: ready-to-implement` (T14) and an audit event with the right classification
- [ ] `tests/engine/langgraph/ci-policy.test.ts` covers the policy-failure path: a fixture commit with a known policy violation results in `Status: awaiting-human-decision` (T16) per ADR-0005's inline-CI substitute for the deferred `blocked` transitions
- [ ] The replay harness `tests/engine/replay.test.ts` is extended with a canned `ci` envelope; `dsf dispatch <NN>` against a ticket at `ready-for-ci` routes through the new path and asserts the expected transition per the canned classification
- [ ] `npm run typecheck` passes
- [ ] `npm test` passes

## Audit
