---
status: accepted
---

# Phase 1 scope: main-path state machine only

Phase 1 ships the main-path state machine (12 states, no `blocked`) plus the two common exits (`needs-info`, `wontfix`). `blocked`, infrastructure-failure transitions (T15, T22, T30), the exception matrix (T31, T32), versioning rules, and append-only enforcement at the FS level are deferred to Phase 2.

**Considered options:**
- *Full spec as written* (`spec-draft.md` in full) — rejected: overloads the 100k–128k local LLM context and inflates the v0 surface area; any bug in the exception paths would block the happy path.
- *Even smaller Phase 1* (just `needs-triage → ready-to-spec → ready-to-implement → done`) — rejected: skipping the review/verify gates violates the safety model that motivates DSF in the first place.
- *Phase 1 = happy path + minimal exception paths* (`needs-info`, `wontfix`, security→human-decision) — chosen.

**Consequences:**
- Phase 1 cannot handle infrastructure failures gracefully; they will surface as Orchestrator errors rather than `blocked` transitions. Acceptable for v0 since users running local LLMs on stable environments rarely hit this.
- Phase 1 cannot detect stale evidence automatically; if a long-lived ticket has its commit changed mid-Workflow, the Orchestrator will not catch it. Phase 2 adds the versioning checks.
- Phase 1's CI handling is inline (the Orchestrator runs checks directly via `bash`), not external. External CI integration is Phase 2.
- The Orchestrator decision procedure and the `agent_result` contract are identical between Phase 1 and Phase 2, so Phase 2 is purely additive (new transitions, new states, new guards) rather than a rewrite.
