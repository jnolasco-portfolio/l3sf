# 08: Verify → LangGraph subgraph

**What to build:** The `verify` role migrates end-to-end. The Verify
subgraph runs the acceptance-criteria checklist against the implementation
commit and emits a `VerifyAnalysis` envelope with per-criterion status
(passed / failed / not_run / blocked). `dsf dispatch <NN>` against a
ticket at `ready-for-verify` routes through the new path; the existing
replay harness exercises the new path against canned envelopes.

**Blocked by:** 02, 03

Status: needs-triage

- [ ] `lib/engine/langgraph/subgraphs/verify.ts` exports `buildVerifySubgraph()` with `VerifySubgraphState` (Zod, including `criteria: CriterionResult[]`), the standard skeleton, and the role's declared tools (`run_tests`, `read_artifact`, `inspect_git_diff`)
- [ ] `dispatch.runAgent({role:'verify', ...})` routes to `buildVerifySubgraph()`
- [ ] The legacy opencode-based verify path is removed from `dispatch.ts`
- [ ] `tests/engine/langgraph/verify.test.ts` drives `buildVerifySubgraph()` directly with a fixture commit and a fixture acceptance-criteria list; the test asserts: (a) per-criterion status is one of `passed | failed | not_run | blocked`, (b) `allCriteriaPassed`, `unverifiedCriteria`, and `formatFailingCriteria` from `lib/verify-analysis.ts` produce the expected output for the emitted result, (c) the envelope `kind === 'verify'`
- [ ] The replay harness `tests/engine/replay.test.ts` is extended with a canned `verify` envelope; `dsf dispatch <NN>` against a ticket at `ready-for-verify` routes through the new path and asserts the expected transition (T20 / T21 / T23) per the canned analysis
- [ ] The repair node handles missing per-criterion status: if any criterion's status is missing or wrong-typed, the repair loop injects the validation issues and retries
- [ ] `npm run typecheck` passes
- [ ] `npm test` passes

## Audit
