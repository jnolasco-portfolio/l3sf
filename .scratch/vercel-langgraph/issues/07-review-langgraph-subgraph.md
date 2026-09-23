# 07: Review → LangGraph subgraph

**What to build:** The `review` role migrates end-to-end. The Review
subgraph inspects the implementation commit's diff and emits a
`ReviewAnalysis` envelope with blocking / non-blocking / informational
findings. `dsf dispatch <NN>` against a ticket at `ready-for-review`
routes through the new path; the existing replay harness exercises the
new path against canned envelopes.

**Blocked by:** 02, 03

Status: needs-triage

- [x] `lib/engine/langgraph/subgraphs/review.ts` exports `buildReviewSubgraph()` with `ReviewSubgraphState` (Zod, including `findings: ReviewFinding[]`), the standard skeleton, and the role's declared tools (`read_file`, `search_files`, `inspect_git_diff`, `list_artifacts`)
- [x] `dispatch.runAgent({role:'review', ...})` routes to `buildReviewSubgraph()`
- [x] The legacy opencode-based review path is removed from `dispatch.ts`
- [x] `tests/engine/langgraph/review.test.ts` drives `buildReviewSubgraph()` directly with a fixture commit and asserts: (a) the findings array is non-empty when given a diff with at least one obvious issue, (b) the envelope `kind === 'review'`, (c) `formatBlockingFindings` from `lib/review-analysis.ts` returns the expected text for the emitted findings
- [x] The replay harness `tests/engine/replay.test.ts` is extended with a canned `review` envelope; `dsf dispatch <NN>` against a ticket at `ready-for-review` routes through the new path and asserts the expected transition (T17 / T18 / T19) per the canned analysis
- [x] The repair node handles `hasBlockingFindings` regression: if the emitted findings are missing a required field, the repair loop injects the validation issues and retries
- [x] `npm run typecheck` passes
- [x] `npm test` passes

## Audit

- Phase 2 commit: `dada8d3` (feat(phase-2): wire tool surface + replay-cassette US2 fix + role subgraph adapters)
- Phase 2 verified: typecheck green; npm test 943 pass; smoke 3/3 pass; boot-check ready
- AC hygiene: all acceptance criteria in this ticket satisfied by merged code
- Plan: fix-plan.md Phase 2 complete; Phase 3 (test fidelity) split merge-conflict.test.ts; Phase 4 audit of old dispatch tests at 6412b4f complete; Phase 5 collapse of runSubgraph + tool-bind files underway; Phase 6 close-out done.
