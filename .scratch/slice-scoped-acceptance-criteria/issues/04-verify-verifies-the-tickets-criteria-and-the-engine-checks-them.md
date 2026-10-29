# 04: Verify verifies the ticket's criteria, and the engine checks them

**What to build:** The verify role's criteria are the ticket's own criteria, not the spec's whole list. The role reports one entry per criterion the ticket owns. The engine refuses a verification that names a criterion the ticket does not own. A ticket whose own criteria all pass now verifies as passed.

**Source:** ADR-0031 § 4.

**Where:** the verify role's prompt in `lib/engine/langgraph/prompts/dsf-verify.md`, the verification envelope's criterion list in `lib/verify-analysis.ts`, the T20/T21/T23 routing guards in `lib/orchestrator-decide.ts`, and the Verification Agent's contract in `docs/spec.md`.

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] The verify role's criterion set is the ticket's checklist. It reports one entry per criterion the ticket owns and no entry for a criterion it does not own.
- [ ] A criterion the ticket owns that was not exercised is reported as `not_run` or `blocked`, with the reason in its notes, and routes to the human-decision state as it does today.
- [ ] A verification that names a criterion the ticket does not own is refused, with a message naming the criterion and the ticket's own criteria.
- [ ] A verification that omits one of the ticket's own criteria is refused, the same way a verification that omits a criterion the spec carries is refused today.
- [ ] A ticket whose own criteria all pass verifies as passed, and the routing guard accepts the passed outcome for that ticket.
- [ ] The role's prompt no longer tells the role to list every criterion in the spec, and no longer tells it that its criteria are the spec's.
- [ ] The engine's check compares the verification's criterion ids against the ticket's checklist, not against the spec's list.
- [ ] The Verification Agent's contract in `docs/spec.md` states that the role verifies the ticket's own criteria.
- [ ] Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.
