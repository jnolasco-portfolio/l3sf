---
status: accepted
---

# Phase 1 scope: main-path state machine only

Phase 1 ships the main-path state machine (12 states, no `blocked`) plus the two common exits (`needs-info`, `wontfix`). `blocked`, infrastructure-failure transitions (T15, T22, T30), the exception matrix (T31, T32), versioning rules, and append-only enforcement at the FS level are deferred to Phase 2.

**Considered options:**
- *Full spec as written* (`spec-draft.md` in full) — rejected: overloads the 100k–128k local LLM context and inflates the v0 surface area; any bug in the exception paths would block the happy path.
- *Even smaller Phase 1* (just `needs-triage → ready-to-spec → ready-to-implement → done`) — rejected: skipping the review/verify gates violates the safety model that motivates L3SF in the first place.
- *Phase 1 = happy path + minimal exception paths* (`needs-info`, `wontfix`, security→human-decision) — chosen.

**Consequences:**
- Phase 1 cannot handle infrastructure failures gracefully; they will surface as Orchestrator errors rather than `blocked` transitions. Acceptable for v0 since users running local LLMs on stable environments rarely hit this.
- Phase 1 cannot detect stale evidence automatically; if a long-lived ticket has its commit changed mid-Workflow, the Orchestrator will not catch it. Phase 2 adds the versioning checks.
- Phase 1's CI handling is inline (the Orchestrator runs checks directly via `bash`), not external. External CI integration is Phase 2.
- The Orchestrator decision procedure and the `agent_result` contract are identical between Phase 1 and Phase 2, so Phase 2 is purely additive (new transitions, new states, new guards) rather than a rewrite.

---

## Amendment (2026-10-16)

The `blocked` transitions named above (T04, T15, T22, T30, T31, T32) were **activated** in `ac63f71` ("chore(phase-2): activate T04, T15, T22, T30, T31, T32 transitions"). The original decision text above is retained as the historical record of what was chosen; this note supersedes it on the specific point of deferral. Per ADR-0029, the "Phase 1" / "Phase 2" naming in the original body is superseded by "current scope" / "deferred scope"; the body is unchanged as the historical record.

Consequences of the activation:

- `lib/state-machine.ts` lists T04/T15/T22/T30 in `TRANSITIONS` and builds T31/T32 synthetically, so `findTransitionById`, `findTransitionByFromTo`, and `legalTransitionsFrom` all resolve them.
- `lib/state-machine.ts`'s per-transition `scope` flag (formerly `phase1`, renamed per ADR-0029) is `true` for every definition, so `findLegalTransition(..., scopeOnly: true)` does not exclude the `blocked` family. The decision layer (`lib/orchestrator-decide.ts`) therefore accepts a `blocked` proposal from a Sub-agent. The guard is the absence of a role that proposes it, not the `scope` flag.
- Earlier documentation still described the deferral (`docs/spec.md` § Blocked-State Persistence, the `lib/state-machine.ts` header comment, and the `qa-e2e-l3sf` skill's exclusion list). Those were corrected alongside this amendment.
