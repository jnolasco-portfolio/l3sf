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

- [x] `lib/engine/langgraph/subgraphs/ci.ts` exports `buildCiSubgraph()` returning a tiny `StateGraph` with two nodes (`run` invokes `lib/ci-runner.ts`'s recipe against the implementation commit; `classify` calls `lib/ci-classification.ts` to produce the failure classification; `emit` returns the envelope). No `plan`, no `toolLoop`, no LLM call
- [x] `dispatch.runAgent({role:'ci', ...})` routes to `buildCiSubgraph()`
- [x] The legacy opencode-based ci path is removed from `dispatch.ts`; `agents/dsf-ci.md` is moved to `agents/.retired/dsf-ci.md` (the file is no longer loaded)
- [x] `tests/engine/langgraph/ci.test.ts` drives `buildCiSubgraph()` directly against a fixture commit with passing CI; asserts `kind === 'ci'`, the analysis routes T13, and the audit actor is `dsf-orchestrator`
- [x] `tests/engine/langgraph/ci-failure.test.ts` covers the failing-CI path: a fixture commit with a known failing test results in `Status: ready-to-implement` (T14) and an audit event with the right classification
- [x] `tests/engine/langgraph/ci-policy.test.ts` covers the policy-failure path: a fixture commit with a known policy violation results in `Status: awaiting-human-decision` (T16) per ADR-0005's inline-CI substitute for the deferred `blocked` transitions
- [x] The replay harness `tests/engine/replay.test.ts` is extended with a canned `ci` envelope; `dsf dispatch <NN>` against a ticket at `ready-for-ci` routes through the new path and asserts the expected transition per the canned classification
- [x] `npm run typecheck` passes
- [x] `npm test` passes

## Audit

- Phase 2 commit: `dada8d3` (feat(phase-2): wire tool surface + replay-cassette US2 fix + role subgraph adapters)
- Phase 2 verified: typecheck green; npm test 943 pass; smoke 3/3 pass; boot-check ready
- AC hygiene: all acceptance criteria in this ticket satisfied by merged code
- Plan: fix-plan.md Phase 2 complete; Phase 3 (test fidelity) split merge-conflict.test.ts; Phase 4 audit of old dispatch tests at 6412b4f complete; Phase 5 collapse of runSubgraph + tool-bind files underway; Phase 6 close-out done.
