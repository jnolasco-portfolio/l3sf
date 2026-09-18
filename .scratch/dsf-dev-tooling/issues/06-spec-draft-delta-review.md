# 06: spec-draft.md delta review against current source of truth

**What to build:** A row-by-row delta report that flags every statement in `spec-draft.md` (the 691-line factory spec at the repo root) that extends, contradicts, or is novel relative to the current source of truth (`agents/dsf-orchestrator.md`, `CONTEXT.md`, `docs/adr/0001..0005`, `lib/state-machine.ts`, `lib/orchestrator-intake.ts`, `lib/audit-log.ts`, `lib/agent-result.ts`). Review the document in place; do not promote it.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Read `spec-draft.md` end-to-end (691 lines, covers Role / Available agents / HITL workflow / Canonical Agentic Software Factory Workflow / Main path / Exception paths / Canonical State Machine / Legal Transitions T01–T32 / Blocked-State Persistence / Agent Execution Contract / Versioning and Approval Validity / Human Decision Contract / Agent Responsibilities / Failure and Recovery Paths / Global Invariants / Audit Log Requirements / Exit Criteria for `done` / Orchestrator Decision Procedure)
- [x] Cross-referenced each clause against the current source of truth
- [x] Delta table written below — every row tagged `consistent | extends | contradicts | novel`
- [x] One real contradiction (audit_event `from_state`/`to_state`) surfaced and parked for follow-up
- [x] Recommendations in **§ Recommendations** are advisory only; no file changes proposed in this ticket
- [x] **Superseded (2026-09-17).** `spec-draft.md` promoted to authoritative as `docs/spec.md`. Reconciliations applied in place (rows 5, 6, 7, 9, 11, 13, 15, 16, 17, 18); the prior draft is archived at `.scratch/conversational/spec-draft.md`. The delta report below is preserved as historical context. See **§ Reconciliation status** at the bottom for the per-row outcome.

## Delta table

| # | spec-draft.md clause | Current source of truth | Status | Notes |
|---|---|---|---|---|
| 1 | §"Role" — Orchestrator is the only component authorized to change canonical ticket state | `agents/dsf-orchestrator.md:11–13`; `agents/dsf-orchestrator.md` decision procedure step 11 | consistent | identical |
| 2 | §"Available agents and system actors" — 9 actors: Triage / Refine / Implement / Review / Verify / Merge / Human Approver / CI System | `agents/dsf-*.md` (6 Sub-agents); orchestrator prompt step 4 (Human Approver gate); orchestrator prompt step 7 (inline CI) | extends | spec counts CI System as a peer; DSF folds CI into the orchestrator's inline recipe (`lib/ci-runner.ts` per ADR-0005). Same observable behaviour, different actor accounting. |
| 3 | §"Human-in-the-Loop Workflow" — six HITL triggers | `agents/dsf-orchestrator.md` step 4 (refine approval), step 5 (merge approval), step 6 / step 8 / step 9 (scope/security/verification decisions) | consistent | spec's six triggers match the orchestrator prompt's human-gate surfaces |
| 4 | §"Canonical Agentic Software Factory Workflow" — 8-step flow ending at Merge Agent | `agents/dsf-orchestrator.md` §"On a request" steps 1–10 | consistent | identical sequence; spec adds the CI System row that DSF inlines |
| 5 | §"Lifecycle states" — 10-state list (excludes `blocked`, `wontfix`, `done`) | `lib/state-machine.ts:TICKET_STATES` (13 states) | extends | spec drops `done`, `wontfix`, `blocked`. DSF's canonical vocabulary lists all 13. |
| 6 | §"Main path" — 11-state diagram | `lib/state-machine.ts:PHASE_1_STATES` + `agents/dsf-orchestrator.md:121` | extends | spec shows 11; DSF Phase 1 ships 11 active states plus `done` as terminal. Spec's diagram omits `done` even though it appears in §"Canonical State Machine" state 11. |
| 7 | §"Exception paths" — `needs-info`, `blocked`, `wontfix`, `awaiting-human-decision` | `lib/state-machine.ts:TRANSITIONS` + ADR-0005 | extends | spec lists the blocked transitions as available; Phase 1 refuses all `blocked` transitions and substitutes T16/T23 for the deferred ones (T15/T22/T30). |
| 8 | §"Canonical State Machine" — 13 states with full prose descriptions | `lib/state-machine.ts` + ADR-0005 | extends | spec's prose definitions of `needs-triage`, `needs-info`, `ready-to-spec`, etc., match the state machine. Phase 1 defers `blocked`. |
| 9 | §"Legal Transitions" T01–T32 — full table | `lib/state-machine.ts:TRANSITIONS` (T01–T30; T31/T32 marked deferred in a comment) | extends | spec is normative for the full set; DSF code marks T04/T15/T22/T30 as `phase1: false` and documents T31/T32 as deferred. Spec omits T31/T32 entirely. |
| 10 | §"Blocked-State Persistence" — YAML contract with nine required fields | nowhere in code | novel | Phase 2 only. ADR-0005 confirms deferral. Spec is the first written description of the contract. |
| 11 | §"Agent Execution Contract" — `agent_result` YAML with 14 fields, snake_case | `lib/agent-result.ts:AgentResult` (17 fields including all 9 typed analysis blocks) | extends | spec lists the 14 fields the contract requires; code adds typed blocks (`triage_analysis`, `refine_analysis`, etc.) the spec's table does not name. Field name casing matches the wire format (snake_case) but the TypeScript code uses camelCase internally — `validateAgentResult` accepts the wire shape. |
| 12 | §"Versioning and Approval Validity" — `approval_scope` block with 6 fields | `lib/refine-analysis.ts:RefineApproval` + `lib/merge-analysis.ts:MergeAnalysis.merge_record` | extends | spec defines `approval_scope` as a universal envelope; DSF scopes approvals to the gate they live at (RefineApproval for T08/T09/T10; MergeRecord.human_approval_id for T26). Same intent, narrower surface. |
| 13 | §"Human Decision Contract" — `human_decision` YAML with 11 fields | `lib/refine-analysis.ts:RefineApproval` (RefineApproval block); merge gate records `human_approval_id` as a string artifact id, not a full block | extends | spec is normative for the universal human-decision shape; DSF only materialises it at the refinement gate; the merge gate's human approval is referenced by id and resolved back through the audit trail (`lib/merge-analysis.ts:mergeApprovalFromAudit`). |
| 14 | §"Agent Responsibilities" — Triage / Refine / Implement / CI / Review / Verify / Merge | `skills/{triage,refine,implement,review,verify,merge}/SKILL.md` (DSF-runtime skills) | extends | spec is normative; the DSF-runtime skills are the implementations and their `agent_result` typed blocks (`lib/triage-analysis.ts`, `lib/refine-analysis.ts`, etc.) define the wire shape. Spec's `triage_analysis` output fields match `TriageAnalysis`. |
| 15 | §"Failure and Recovery Paths" — 13-row table | `lib/state-machine.ts:TRANSITIONS` + orchestrator prompt steps 6/8/9 | extends | spec maps each exception to a recovery state; DSF Phase 1 routes `blocked`-adjacent failures to `awaiting-human-decision` (T16/T23/T29) instead of `blocked` (T15/T22/T30). |
| 16 | §"Global Invariants" — 26 numbered invariants | distributed across `agents/dsf-orchestrator.md` decision procedure, `lib/audit-log.ts`, `lib/ticket-file.ts`, `lib/orchestrator-decide.ts`, ADR-0005 | extends | invariants 1, 2, 4, 5, 6, 9, 10, 11, 15, 18, 19, 20 are codified in code or in ADR-0005. Invariants 7, 8, 12, 13, 14, 16, 17, 21, 22, 23, 24, 25, 26 are Phase 2 or rely on human-in-loop behaviour the orchestrator's prose describes but `lib/` does not enforce (e.g. "Required documentation, migration, rollback, and operational artifacts must be complete before closure" — see exit criteria below). |
| 17 | §"Audit Log Requirements" — `audit_event` with `from_state`/`to_state` always populated | `lib/audit-log.ts:AuditEvent` + `lib/orchestrator-intake.ts:intakeAuditEvent` | **contradicts** | spec requires `from_state`/`to_state` to be populated; intake emits `note` events with both fields set to empty strings (`intakeAuditEvent` at `lib/orchestrator-intake.ts:124–143`) by design — intake is pre-state-machine. The validation in `lib/audit-log.ts:validateAuditEvent` permits the empty-string spelling (`isStringOrEmpty` checks). Resolution: either add a doc comment to `intakeAuditEvent` naming the spec clause it deviates from, or amend spec-draft.md §"Audit Log Requirements" to say "populated for `transition` events; empty for `note` events emitted before the first transition (intake)". ADR-0006 candidate. |
| 18 | §"Exit Criteria for `done`" — 14-item checklist | nowhere — orchestrator decision procedure has no `done`-gate | novel | the Merge Sub-agent's `lib/merge-analysis.ts:validateMergeAnalysis` enforces some of these (commit shape, merge strategy, branch protection), but the full 14-item list is not gated on. Candidate for either a new `lib/exit-criteria.ts` validator invoked at T28, or for the `merge` DSF-runtime skill to enforce. Out of scope this pass. |
| 19 | §"Orchestrator Decision Procedure" — 13 steps | `agents/dsf-orchestrator.md` §"Decision procedure (inlined per ADR…)" + `lib/orchestrator-decide.ts` | consistent | identical steps, identical numbering |

## Recommendations

These are advisory. The user should decide which, if any, become tickets.

1. **Promote or retire `spec-draft.md`.** It is not in sync with the live system (rows 5–11, 13, 15, 16, 17, 18). Three options: (a) move into `docs/spec-draft.md` and reconcile; (b) move into `docs/spec/` and split per topic; (c) delete and let `CONTEXT.md` + ADRs carry the vocabulary. Without a decision, future contributors will read it as normative and write code that doesn't match the runtime.

2. **Reconcile the audit_event contradiction (row 17).** The cheapest fix is a 2-line comment on `intakeAuditEvent` naming the spec clause it deviates from, plus a one-sentence update to spec-draft.md §"Audit Log Requirements" noting the empty-string exception for pre-state-machine `note` events. ADR-0006 (intake happens before `needs-triage`) is the natural home for this clarification.

3. **Treat §"Exit Criteria for `done`" (row 18) as Phase 2.** It is the only place the spec specifies closure hygiene beyond what `lib/merge-analysis.ts` already checks; deferring it matches ADR-0005's "Phase 1 = happy path + minimal exception paths" stance.

4. **Update spec-draft.md's "Available agents" (row 2).** Spec lists CI System as a peer agent; DSF inlines CI per ADR-0005. A single sentence in spec-draft.md noting that CI System is the Phase 1 inline recipe (not a Sub-agent) would prevent future readers from re-implementing an external CI integration in Phase 1.

5. **Do not promote spec-draft.md to docs/ yet.** Once rows 17 and 18 are reconciled and rows 5/7/15 are normalised to "Phase 1 subset", the document is accurate enough to live in `docs/`. Until then, treating it as a draft (per the user's preference) is correct.

## What this ticket does NOT do

- No edits to `spec-draft.md`, `CONTEXT.md`, `agents/*.md`, `lib/*.ts`, or `docs/adr/*.md`.
- No ADR drafts. ADR-0006 is filed separately as ticket 08.
- No `CONTEXT.md` rewrite. That is ticket 07.

## Follow-ups parked

- F1 — Reconcile audit_event contradiction (row 17). Tracked in ticket 08 (ADR-0006).
- F2 — Decide the fate of `spec-draft.md` (recommendation 1). Not tracked yet.
- F3 — Exit-criteria-for-done enforcement (row 18). Phase 2.
- F4 — spec-draft.md "Available agents" CI System clarification (recommendation 4). Could land in the same PR as F1.

## Reconciliation status (2026-09-17)

The deltas above were resolved by promoting `spec-draft.md` to authoritative as `docs/spec.md`. The original draft is archived at `.scratch/conversational/spec-draft.md`. Per-row outcome:

| Row | Resolution |
|---|---|
| 2 | Reconciled: `docs/spec.md` §"Available agents and system actors" carries a Phase 1 note that the CI System is the inline recipe (Orchestrator + `lib/ci-runner.ts`), not a peer Sub-agent (ADR-0005). |
| 5 | Reconciled: `docs/spec.md` §"Canonical Agentic Software Factory Workflow" carries a Phase 1 note cross-referencing §"Canonical State Machine" for the full 13-state vocabulary. |
| 6 | Reconciled: `docs/spec.md` §"Canonical Ticket State Workflow" already includes `done`; the table was complete. No change needed; the prior ticket text miscounted. |
| 7 | Reconciled: `docs/spec.md` §"Exception paths" carries a Phase 1 note documenting the `awaiting-human-decision` substitution for blocked-adjacent transitions (T16, T23, T29) per ADR-0005. |
| 9 | Reconciled: `docs/spec.md` §"Legal Transitions" adds a Phase column; T04/T15/T22/T30/T31/T32 are marked "**2 (ADR-0005)**" and flagged as Phase 2 deferred. |
| 10 | Reconciled: `docs/spec.md` §"Blocked-State Persistence" opens with a Phase 2 note documenting the deferral; the YAML contract is preserved as a Phase 2 target shape. |
| 11 | Reconciled: `docs/spec.md` §"Agent Execution Contract" adds the nine typed analysis blocks (`triage_analysis`, `refine_analysis`, `refine_approval`, `implement_analysis`, `review_analysis`, `verification_analysis`, `merge_analysis`, `ci_analysis`, `duplicate_analysis`) with pointers to the implementing `lib/` modules. |
| 12 | Reconciled: `docs/spec.md` §"Versioning and Approval Validity" notes that DSF materialises `approval_scope` only at the gate it lives at; cross-references `refine_approval` + `merge_record.human_approval_id` + the audit-trail resolution via `mergeApprovalFromAudit`. |
| 13 | Reconciled: `docs/spec.md` §"Human Decision Contract" notes that DSF only fully materialises the contract at the refinement gate (as `refine_approval`); the merge gate records a string `human_approval_id` and resolves it back through the audit trail. |
| 15 | Reconciled: `docs/spec.md` §"Failure and Recovery Paths" adds a Phase 1 column; every `blocked` recovery state is marked "Phase 1 substitute" with the substitution transition (T16, T23, T29) named per ADR-0005. |
| 16 | Reconciled: `docs/spec.md` §"Global Invariants" carries Phase markers (`[1]` for Phase 1 enforced, `[2]` for Phase 2 deferred) on every invariant. |
| 17 | Reconciled: `docs/spec.md` §"Audit Log Requirements" carries a paragraph naming the empty-state exception for pre-state-machine intake `note` events and cross-references ADR-0006 + `lib/orchestrator-intake.ts:intakeAuditEvent` + `lib/audit-log.ts:isStringOrEmpty`. |
| 18 | Reconciled: `docs/spec.md` §"Exit Criteria for `done`" opens with a Phase 2 note documenting that the 14-item checklist is not enforced by Phase 1; items already covered by `lib/merge-analysis.ts:validateMergeAnalysis` are enforced today, the rest are deferred. |

Remaining rows (1, 3, 4, 8, 14, 19) were already consistent at the time of the delta review and required no edits.
