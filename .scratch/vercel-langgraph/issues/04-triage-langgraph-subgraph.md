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

- [ ] `lib/engine/langgraph/subgraphs/triage.ts` exports `buildTriageSubgraph()` returning a `StateGraph` with the `plan → toolLoop → repair → emit` skeleton, role-specific `TriageSubgraphState` (Zod), and binding to the role's declared tools
- [ ] `dispatch.runAgent({role:'triage', ...})` routes to `buildTriageSubgraph()` via the `role → factory` registry added in ticket 02
- [ ] The legacy opencode-based triage path is removed from `dispatch.ts` (no env injection, no spawn for role='triage')
- [ ] `tests/engine/langgraph/triage.test.ts` drives `buildTriageSubgraph()` directly with a fixture ticket and asserts the emitted envelope's `kind === 'triage'` and that the analysis block is structurally valid against `TriageAnalysisSchema`
- [ ] The replay harness `tests/engine/replay.test.ts` is extended with a canned `triage` envelope; `dsf dispatch 01 --feature=...` drives the new path end-to-end and asserts `Status: ready-to-spec` plus the audit event for T02
- [ ] All existing dispatch tests pass (`tests/engine/dispatch.test.ts`, `tests/engine/dispatch-harness.test.ts`, `tests/engine/dispatch-harness.test.ts`)
- [ ] The repair node is wired: feeding the subgraph a malformed tool result triggers one bounded retry; exceeding the budget (default 2) emits `human_decision_required`
- [ ] The transient-failure retry (`TIMEOUT`, `RATE_LIMITED`) is wired through the same exponential backoff as ADR-0010 (5s → 10s → 20s, 3 attempts)
- [ ] `npm run typecheck` passes
- [ ] `npm test` passes

## Audit
