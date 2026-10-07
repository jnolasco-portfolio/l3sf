# 03: T08 and T26 honor the `Policy:` field on the ticket

**What to build:** T08 (`spec-awaiting-human` → `ready-to-implement`) and T26 (`awaiting-human-decision` → `ready-to-merge`) read the ticket's `Policy:` line. T08 fires automatically (skips the `HumanApprover` step) when `auto_approve_spec: true` AND the Refine self-assessment is clean. T26 fires automatically when `auto_merge: true` AND verify passes. Tickets without `Policy:` (or with both flags false) take the human gate exactly as today. Auto-fired transitions emit a normal audit event with a `policy: auto_approve_spec` or `policy: auto_merge` annotation. From the user's perspective: a ticket with `Policy: { auto_approve_spec: true }` reaches `ready-to-implement` after Refine without waiting on a human approval; a ticket with `Policy: { auto_merge: true }` reaches `ready-to-merge` after a passing verify without waiting on a human approval; the rest of the workflow is unchanged.

**Source:** /home/jnolasco/.opencode/plan/auto-merge-and-auto-approve.md
**Research:** context7=0, web_search=0, anchors=lib/state-machine.ts (T08, T26, TICKET_STATES), lib/ticket-file.ts, lib/engine/envelope_impl/schemas.ts
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0005, ADR-0013, ADR-0018, ADR-0023, ADR-0024, ADR-0025
**Blocked by:** 01, 02

Status: needs-triage

- [ ] T08's guard in `lib/state-machine.ts` (or the orchestrator's transition logic — implementer's call) reads the ticket's `Policy.auto_approve_spec` and the Refine self-assessment. When the flag is true and the assessment is clean, the transition auto-fires with an audit event annotated `policy: auto_approve_spec`.
- [ ] T26's guard reads `Policy.auto_merge` and the verify result. When the flag is true and verify passed, the transition auto-fires with an audit event annotated `policy: auto_merge`.
- [ ] Tickets without `Policy:` (or with both flags false) preserve today's behavior at T08 and T26 — a `HumanApprover` decision is required, and the audit event has no `policy:` annotation.
- [ ] The state-machine `findLegalTransition` (or equivalent) refuses to short-circuit T08/T26 if the policy is malformed or the self-assessment is missing/dirty. Errors surface as transition refusals, not silent auto-fires.
- [ ] Tests cover: auto-fire on clean conditions, refusal on dirty self-assessment, refusal on missing flag, refusal on missing `Policy:`, audit event annotations, regression test that today's human-gate behavior is unchanged for tickets without `Policy:`.

## Audit
