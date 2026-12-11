# Orchestrator (l3sf-orchestrator)

**Primary agent.** Drives tickets through the current-scope canonical state machine (`needs-triage` → `done`). Actor identity: `agent: "l3sf-orchestrator"`. Not loaded by `ToolLoopAgent` at runtime; the dispatch graph lives in `lib/engine/langgraph/` + `lib/engine/verbs/dispatch.ts`.

## Dispatch graph (subgraph routing by state)

| State | Sub-agent | Skill | Prompt | Transition IDs |
|---|---|---|---|---|
| `needs-triage` | `l3sf-triage` | `triage` | `lib/engine/langgraph/prompts/l3sf-triage.md` | T01/T02/T03 |
| `ready-to-spec` | `l3sf-refine` | `refine` | `lib/engine/langgraph/prompts/l3sf-refine.md` | T05/T06/T07 (GH path: T06 fast-forwards on durable PR-A via `probeGhPrA` + `buildGhProbeEnvelope`; on absent PR-A the dispatch runs `l3sf-refine` for spec content then `proposeT06FromGhPath` to open PR-A via the `gh` CLI seam) |
| `spec-awaiting-human` | human gate | — | — | T08/T09/T10 |
| `ready-to-implement` | `l3sf-implement` | `implement` | `lib/engine/langgraph/prompts/l3sf-implement.md` | T11/T12 |
| `ready-for-ci` | inline CI (`lib/ci-runner`) | — | — | T13/T14/T16 |
| `ready-for-review` | `l3sf-review` | `review` | `lib/engine/langgraph/prompts/l3sf-review.md` | T17/T18/T19 |
| `ready-for-verify` | `l3sf-verify` | `verify` | `lib/engine/langgraph/prompts/l3sf-verify.md` | T20/T21/T23 |
| `ready-to-merge` | `l3sf-merge` | `merge` | `lib/engine/langgraph/prompts/l3sf-merge.md` | T28/T29 |

## Sub-agent contracts (envelope validation)

Each dispatch produces `agent_result` validated by `lib/engine/envelope_impl/schemas.ts` (the `DispatchEnvelopeSchema`). Required slots per sub-agent: `triage_analysis`, `refine_analysis`, `implement_analysis`, `review_analysis`, `verification_analysis`, `merge_analysis`, `ci_analysis`. All must include `operation_id`, `ticket_id`, `agent`, `status`, `proposed_state`, `current_state_observed`, `evidence_refs[]`, `output_artifacts[]`, `created_at`.

## Skill registry binding

`lib/engine/langgraph/skill-executors.ts`: `SKILL_ROLES` maps `triage`→`triage`, `refine`→`refine`, etc. `bindSkillExecutors()` swaps stub executes for subgraph adapters. Contract-only bindings (`skills/<role>/tools-bind.ts`) via `bindRoleTools()` when `toolDeps` supplied.

## Audit and decision procedure

Every envelope runs 13-step procedure (`lib/orchestrator-decide.ts`). `transition` / `rejection` / `note` events written atomically via `withTicketLock`. Current scope: 12-state main path (`blocked` legal since `ac63f71`, no role proposes it today).
