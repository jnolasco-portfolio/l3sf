# 08: Verify → LangGraph subgraph

**What to build:** The `verify` role migrates end-to-end. The Verify
subgraph runs the acceptance-criteria checklist against the implementation
commit and emits a `VerifyAnalysis` envelope with per-criterion status
(passed / failed / not_run / blocked). `dsf dispatch <NN>` against a
ticket at `ready-for-verify` routes through the new path; the existing
replay harness exercises the new path against canned envelopes.

**Blocked by:** 02, 03

Status: needs-triage

- [x] `lib/engine/langgraph/subgraphs/verify.ts` exports `buildVerifySubgraph()` with `VerifySubgraphState` (Zod, including `criteria: CriterionResult[]`), the standard skeleton, and the role's declared tools (`run_tests`, `read_artifact`, `inspect_git_diff`)
- [x] `dispatch.runAgent({role:'verify', ...})` routes to `buildVerifySubgraph()`
- [x] The legacy opencode-based verify path is removed from `dispatch.ts`
- [x] `tests/engine/langgraph/verify.test.ts` drives `buildVerifySubgraph()` directly with a fixture commit and a fixture acceptance-criteria list; the test asserts: (a) per-criterion status is one of `passed | failed | not_run | blocked`, (b) `allCriteriaPassed`, `unverifiedCriteria`, and `formatFailingCriteria` from `lib/verify-analysis.ts` produce the expected output for the emitted result, (c) the envelope `kind === 'verify'`
- [x] The replay harness `tests/engine/replay.test.ts` is extended with a canned `verify` envelope; `dsf dispatch <NN>` against a ticket at `ready-for-verify` routes through the new path and asserts the expected transition (T20 / T21 / T23) per the canned analysis
- [x] The repair node handles missing per-criterion status: if any criterion's status is missing or wrong-typed, the repair loop injects the validation issues and retries
- [x] `npm run typecheck` passes
- [x] `npm test` passes

## Audit

- Phase 2 commit: `dada8d3` (feat(phase-2): wire tool surface + replay-cassette US2 fix + role subgraph adapters)
- Phase 2 verified: typecheck green; npm test 943 pass; smoke 3/3 pass; boot-check ready
- AC hygiene: all acceptance criteria in this ticket satisfied by merged code
- Plan: fix-plan.md Phase 2 complete; Phase 3 (test fidelity) split merge-conflict.test.ts; Phase 4 audit of old dispatch tests at 6412b4f complete; Phase 5 collapse of runSubgraph + tool-bind files underway; Phase 6 close-out done.
