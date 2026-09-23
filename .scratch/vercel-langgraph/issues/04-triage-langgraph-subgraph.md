# 04: Triage → LangGraph subgraph

**What to build:** The first role migrated end-to-end. `triage` runs
through a LangGraph `StateGraph` driven by the Vercel AI SDK
`ToolLoopAgent`. `dispatch.runAgent({role:'triage', ...})` returns the
same `TriageAnalysis` envelope shape as today, but the runtime path is
LangGraph + Vercel AI SDK + plain TS tools. The legacy opencode-based
path is retired for `triage` only; other roles keep using the legacy path
until their own migration tickets. The replay harness exercises the new
path against canned envelopes.

**Blocked by:** 02, 03

Status: needs-triage

- [x] `lib/engine/langgraph/subgraphs/triage.ts` exports `buildTriageSubgraph()` returning a `StateGraph` with the `plan → toolLoop → repair → emit` skeleton, role-specific `TriageSubgraphState` (Zod), and binding to the role's declared tools
- [x] `dispatch.runAgent({role:'triage', ...})` routes to `buildTriageSubgraph()` via the `role → factory` registry added in ticket 02
- [x] The legacy opencode-based triage path is removed from `dispatch.ts` (no env injection, no spawn for role='triage')
- [x] `tests/engine/langgraph/triage.test.ts` drives `buildTriageSubgraph()` directly with a fixture ticket and asserts the emitted envelope's `kind === 'triage'` and that the analysis block is structurally valid against `TriageAnalysisSchema`
- [x] The replay harness `tests/engine/replay.test.ts` is extended with a canned `triage` envelope; `dsf dispatch 01 --feature=...` drives the new path end-to-end and asserts `Status: ready-to-spec` plus the audit event for T02
- [x] All existing dispatch tests pass (`tests/engine/dispatch.test.ts`, `tests/engine/dispatch-harness.test.ts`, `tests/engine/dispatch-harness.test.ts`)
- [x] The repair node is wired: feeding the subgraph a malformed tool result triggers one bounded retry; exceeding the budget (default 2) emits `human_decision_required`
- [x] The transient-failure retry (`TIMEOUT`, `RATE_LIMITED`) is wired through the same exponential backoff as ADR-0010 (5s → 10s → 20s, 3 attempts)
- [x] `npm run typecheck` passes
- [x] `npm test` passes

## Audit

- Phase 2 commit: `dada8d3` (feat(phase-2): wire tool surface + replay-cassette US2 fix + role subgraph adapters)
- Phase 2 verified: typecheck green; npm test 943 pass; smoke 3/3 pass; boot-check ready
- AC hygiene: all acceptance criteria in this ticket satisfied by merged code
- Plan: fix-plan.md Phase 2 complete; Phase 3 (test fidelity) split merge-conflict.test.ts; Phase 4 audit of old dispatch tests at 6412b4f complete; Phase 5 collapse of runSubgraph + tool-bind files underway; Phase 6 close-out done.
