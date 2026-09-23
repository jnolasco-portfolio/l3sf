# 02: Vercel AI SDK + LangGraph deps + provider + planner subgraph

**What to build:** The wiring that lets any role call a model. After this
ticket, the harness depends on `ai`, `@ai-sdk/<provider>`, and
`@langchain/langgraph`; `lib/ai/provider.ts` exposes a configured model;
and a small `planner` subgraph at
`lib/engine/langgraph/subgraphs/planner.ts` exercises the SDK by producing
a typed dispatch plan from a prompt. The Engine still talks to
`runAgent({role, prompt, promptArgs})`; no worker role is migrated yet.
This unblocks every per-role migration ticket (04–10).

**Blocked by:** 01

Status: needs-triage

- [x] `package.json` adds `ai`, `@ai-sdk/<provider>` (default `anthropic`), and `@langchain/langgraph` as runtime deps; `npm install` succeeds with no peer warnings
- [x] `lib/ai/provider.ts` exports `getModel(roleHint?: string): LanguageModel` reading from `DSF_MODEL` env or `dsf.config.json` `model` field, falling back to a sensible default per role
- [x] A new `lib/ai/` directory contains `provider.ts`, `errors.ts` (typed errors: `MODEL_NOT_CONFIGURED`, `RATE_LIMITED`, `TIMEOUT`), and `streaming.ts` (a thin wrapper if any role needs `streamText`)
- [x] `lib/engine/langgraph/` directory exists with `state.ts` (a typed `BaseSubgraphState` Zod schema reused by every role subgraph), `repair.ts` (the bounded-retry repair helper that injects `ZodError.issues` into the next tool-loop turn), and `subgraphs/` (one directory for per-role factories)
- [x] `lib/engine/langgraph/subgraphs/planner.ts` exports `buildPlannerSubgraph()` returning a `StateGraph` with two nodes (`plan` calls `generateObject` against the dispatch-plan Zod; `emit` returns the plan as a `FlattenedEnvelope`)
- [x] `lib/engine/langgraph/subgraphs/planner.test.ts` drives the planner subgraph directly with a fixture prompt and asserts the typed plan output; this test does NOT touch the CLI
- [x] `dispatch.runAgent({role: 'planner', ...})` works end-to-end: it builds the planner subgraph, invokes it, and returns the same `Envelope` shape the rest of the dispatch already produces
- [x] The existing replay harness (`tests/engine/replay.test.ts`) still passes against the dispatch without modification — the planner subgraph is wired in parallel to the legacy path; the legacy path stays until ticket 04 retires it for triage
- [x] `tests/ai/provider.test.ts` exists with at least one test that calls `getModel()` and asserts it returns a `LanguageModel` (mocked if necessary)
- [x] `npm run typecheck` passes
- [x] `npm test` passes

## Audit

- Phase 2 commit: `dada8d3` (feat(phase-2): wire tool surface + replay-cassette US2 fix + role subgraph adapters)
- Phase 2 verified: typecheck green; npm test 943 pass; smoke 3/3 pass; boot-check ready
- AC hygiene: all acceptance criteria in this ticket satisfied by merged code
- Plan: fix-plan.md Phase 2 complete; Phase 3 (test fidelity) split merge-conflict.test.ts; Phase 4 audit of old dispatch tests at 6412b4f complete; Phase 5 collapse of runSubgraph + tool-bind files underway; Phase 6 close-out done.
