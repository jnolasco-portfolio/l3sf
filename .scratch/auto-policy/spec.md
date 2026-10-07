---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
iter: "1"
---

# Per-ticket `Policy:` field for auto-merge and auto-approve

DSF today has two `HumanApprover` transitions: T08 (`spec-awaiting-human` → `ready-to-implement`) and T26 (`awaiting-human-decision` → `ready-to-merge`). For a solo user with many target repos, both gates are friction on low-risk work (docs, tests, chore). This feature adds a typed `Policy:` line to the ticket front matter with two booleans (`auto_merge`, `auto_approve_spec`), wires the state machine to honor the flags under named conditions, and ships a `dsf policy apply | remove | show` verb to set policy across a matching set of tickets in one pass.

## Problem Statement

DSF's safety model is built around explicit human approval at every load-bearing transition. That model is correct. It is also expensive when the only committer is the user, the only environment is a laptop, and the work is low-risk. T08 and T26 fire on every such ticket. There is no per-ticket escape valve: a human must approve every spec and every merge, even when the work is a docs typo or a test addition.

The user wants a way to opt specific tickets out of the human step without removing the gate from the state machine.

## Proposed Solution

A typed `Policy:` line in the ticket front matter. Two booleans. Per-ticket only; no inheritance. The state machine reads the ticket; nothing else.

A new `dsf policy apply | remove | show` verb writes the field across a set of matching tickets in one pass. The LLM matches tickets within the current repo against a natural-language directive (feature directory, work type, status, urgency, impact, or any combination). Stateful by default. `--force` overrides refusal to overwrite.

T08 auto-fires when `auto_approve_spec: true` AND the Refine self-assessment is clean. T26 auto-fires when `auto_merge: true` AND verify passes. Both emit a normal audit event with a `policy:` annotation so every auto-fired transition is reconstructible from the log alone.

The Refine Sub-agent's T06 output gains a structured self-assessment block (scope, AC coverage, ADR refs, glossary terms, risk count) that T08 reads.

## Out of Scope

- **Repo policy file as defaults.** Dropped. The user wants per-ticket only. The bulk verb covers "set policy on a set of tickets" without a defaults mechanism.
- **Trusted-author check / required-policy list.** Deferred until DSF is multi-user. The typed `auto_merge` boolean makes retrofit a one-line change in the T26 guard.
- **N-cycle spec-stability window.** Deferred until there is a reviewer whose trust cannot be calibrated directly.
- **Per-repo `min_confidence` multiplicity.** A single global default is enough.
- **Cross-repo bulk apply.** The verb is one-repo-per-invocation by design.
- **`spec` as a new `WORK_TYPES` value.** The lifecycle state `ready-to-spec` already carries the meaning; adding a parallel work type would split one concept across two fields.
- **Auto-merge for tickets with untrusted diffs.** Per `agents/dsf-ci.md` G2/G6 gaps; address those first, then revisit auto-merge.

## User Stories

- As a solo maintainer, I want to mark a low-risk ticket (docs, test, chore) so it skips the merge-approval gate, so I am not the bottleneck on my own work.
- As a solo maintainer, I want to mark a ticket where the spec is well-bounded so it skips the spec-approval gate, so I do not re-read specs I already trust.
- As a solo maintainer, I want a single command that sets policy on all matching tickets in a feature, so I do not edit N ticket files by hand.
- As a solo maintainer, I want a sanity check command that lists every ticket's current policy, so I can audit before a bulk action.
- As a future multi-user maintainer, I want the policy shape to support a `maintainers` allowlist as a one-line guard change, so the multi-user retrofit is cheap.

## Functional Requirements

1. **Ticket format** — the ticket file accepts an optional `Policy:` line in the front matter with two booleans (`auto_merge`, `auto_approve_spec`). A missing line is equivalent to `{ auto_merge: false, auto_approve_spec: false }`. Source: `docs/agents/issue-tracker.md`.
2. **Envelope schema** — `lib/engine/envelope_impl/schemas.ts` adds a Zod-validated `Policy` object to the ticket envelope. Malformed values (non-boolean, unknown keys) are contract violations the validator rejects.
3. **Audit event schema** — a new audit event `kind` `policy_write` carries a typed payload (ticket id, directive, scope, matching ticket ids, timestamp).
4. **State machine T08** — when `auto_approve_spec: true` AND the Refine self-assessment is clean, T08 auto-fires with an audit event annotated `policy: auto_approve_spec`. Otherwise T08 behaves as today.
5. **State machine T26** — when `auto_merge: true` AND verify passed, T26 auto-fires with an audit event annotated `policy: auto_merge`. Otherwise T26 behaves as today.
6. **Refine self-assessment** — `RefineAnalysisSchema` gains a `self_assessment` block (scope, ac_coverage, adr_refs, glossary_terms, risks, risk_count). The Refine Sub-agent's prompt instructs it to emit the block on every T06.
7. **Bulk verb** — `dsf policy apply | remove | show` is registered in the engine's verb dispatch. Apply and remove scope to the current repo (no cross-repo). Both are stateful by default; `--yes` skips the confirm; `--force` overrides the overwrite refusal.
8. **Matching** — the verb's LLM matches tickets by feature directory, work_type, status, urgency, impact, or any combination the directive names. Body text matching is a fallback when no structural matcher fits.
9. **Audit per write** — every apply/remove emits one `policy_write` audit event per affected ticket.

## Non-Functional Requirements

- **Atomicity** — a bulk apply that fails partway through leaves a partial set; the audit log records exactly which tickets were written.
- **No new LLM in the gate** — the policy and self-assessment are data, not prompts. T08/T26 decisions are deterministic reads of typed fields.
- **Backward compatibility** — existing tickets without `Policy:` continue to parse and route as today. Existing Refine consumers that ignore unknown fields still work; strict validators pass after the schema update.

## Testing Strategy

- **Per-ticket unit tests** — every AC has a unit test that exercises the documented behavior. Tests live next to the code they cover.
- **State-machine guard tests** — T08/T26 each have a test matrix: clean conditions auto-fire, dirty conditions refuse, missing `Policy:` falls back to today's behavior. The transition-refusal path is the load-bearing regression defense.
- **Bulk verb tests** — matching by feature dir, work type, status; stateful confirm; `--yes` skip; `--force` overwrite; cross-repo scope refusal; audit event per write.
- **Schema validation tests** — valid `Policy:` parses; missing field parses to all-flags-false; malformed value rejected; unknown keys rejected.
- **Refine self-assessment tests** — the schema parses all five fields; the clean/dirty classification works; the Refine skill's prompt contains the new emit rule.
- **Regression tests** — every existing ticket-routing test passes unchanged. Today's T08/T26 behavior for tickets without `Policy:` is asserted explicitly.

## Testable Acceptance Criteria

- [ ] Given a ticket with `Policy: { auto_approve_spec: true }` AND a clean Refine self-assessment, when T08 fires, then the transition auto-fires without a human step and the audit log records `policy: auto_approve_spec`. _(lifted)_
- [ ] Given a ticket with `Policy: { auto_merge: true }` AND a passing verify, when T26 fires, then the transition auto-fires without a human step and the audit log records `policy: auto_merge`. _(lifted)_
- [ ] Given a ticket without `Policy:` (or with both flags false), when T08 or T26 fires, then the human gate is required and the audit event has no `policy:` annotation. _(lifted)_
- [ ] Given `dsf policy apply "auto merge all docs tickets from feature xyz"`, when the verb runs without `--yes`, then it prints the matching ticket list and writes on `y`; with `--yes`, then it writes without the print. _(lifted)_
- [ ] Given a ticket with an existing `Policy:` value, when `dsf policy apply` would overwrite it, then the verb refuses without `--force`. _(lifted)_
- [ ] Given `dsf policy remove <directive>`, when the verb runs, then it clears the flags per matching ticket and emits one `policy_write` audit event per ticket. _(lifted)_
- [ ] Given `dsf policy show`, when the verb runs, then it lists every ticket in the repo and its current `Policy:` value (or `<unset>`). _(lifted)_
- [ ] Given the Refine Sub-agent completes T06, when the analysis envelope is written, then it contains a `self_assessment` block with scope, ac_coverage, adr_refs, glossary_terms, risks, and risk_count. _(lifted)_

## Edge Cases

- **Bulk apply with zero matches** — verb exits 0 with an empty match list; no audit event.
- **Bulk apply with `Policy-Set-By: manual` audit field** — `remove` refuses without `--force` (open item: the manual/auto distinction is a new audit field; first cut may refuse every overwrite).
- **State machine refuses malformed `Policy:`** — surfaces as a transition refusal, not a silent fallback. The error message names the malformed field.
- **State machine refuses to auto-fire when self-assessment is dirty** — same refusal path. T08 does not silently fall back to the human gate; it refuses the transition, and the orchestrator surfaces the refusal.
- **Verb invoked outside a DSF repo** — refuses with a "no tickets found" error.
- **Verb invoked with a directive that names a cross-repo scope** — refuses; the verb never reads outside the current repo.

## Error-Handling Requirements

- Malformed `Policy:` is a contract violation; the validator's error names the field and the expected type.
- A bulk apply's audit log records exactly which tickets were written, even if the apply fails mid-flight.
- T08 / T26 refusals (malformed policy, dirty self-assessment, missing verification) are transition refusals, not silent fallbacks. The orchestrator surfaces the refusal with the named reason.
- The verb's `--force` flag is a typed, documented override; the audit log records when it was used.

## External Dependencies

None. No new libraries, no new CLI tools, no new services. The work is contained in `lib/`, `skills/`, `docs/agents/`, and `docs/adr/`.

## Codebase Anchors

- `lib/state-machine.ts` — `TICKET_STATES`, `TRANSITIONS` (T08, T26), `findLegalTransition`, `roleForState`. The state-machine guards read Policy and self-assessment.
- `lib/engine/envelope_impl/schemas.ts` — `TriageAnalysisSchema`, `RefineAnalysisSchema` (gains self_assessment), audit event schema (gains `policy_write`), ticket envelope (gains `Policy`).
- `lib/ticket-file.ts` — `Status:` line, `## Comments`, `## Audit` parsing; `regenerateAcceptanceChecklist`.
- `lib/engine/verbs/` — verb dispatch table. New `policy.ts` lives here.
- `skills/dsf-refine/SKILL.md` — Refine Sub-agent prompt; gains the self-assessment emit rule.
- `docs/agents/issue-tracker.md` — ticket format doc; gains the `Policy:` section.
- `docs/adr/0025-ticket-policy-auto-merge-and-auto-approve.md` — design ADR.
- `agents/dsf-refine.md`, `agents/dsf-triage.md` — role cards; unchanged unless prompt changes are needed.

## Data and Migration Considerations

- **Existing tickets** — without `Policy:` — parse unchanged. The validator treats a missing field as `{ auto_merge: false, auto_approve_spec: false }`. No migration step is required.
- **Existing Refine consumers** — that ignore unknown fields — pass unchanged. Consumers that validate strictly need a one-line schema update (add `self_assessment` to the known-fields list).
- **Audit log** — append-only invariant unchanged. New event kind `policy_write` joins the existing kinds. Existing readers that ignore unknown kinds pass unchanged.
- **Existing state-machine guards** — for tickets without `Policy:` — pass unchanged because the guards' default behavior is "human gate required," which is today's behavior. No regression.

## Security and Privacy Considerations

- **Per-ticket only, no cross-cuts.** A malicious or compromised ticket cannot affect other tickets' policy. The bulk verb is the only cross-ticket path, and it scopes to one repo.
- **No external network calls.** The bulk verb's LLM call (matching) does not fetch from outside the repo. No prompt-injection surface from the network.
- **Audit trail.** Every policy write and every auto-fired transition is logged. A future auditor can reconstruct the full history from the append-only audit log.
- **Deferred.** Trusted-author check, required-policy list, secret detection on policy fields — none of these exist in this cut. The threat model is one user on one laptop; these are tax paid before the threat exists. The typed `auto_merge` boolean is what makes retrofit a one-line change in the T26 guard when DSF goes multi-user.

## Observability Requirements

- **Audit log** — the primary observability surface. Every `policy_write` event is queryable; every auto-fired T08/T26 is queryable by `policy:` annotation.
- **State-machine refusal messages** — when T08/T26 refuse to auto-fire (malformed policy, dirty self-assessment, missing verify), the refusal message names the reason.
- **Bulk verb output** — the matching list before write, the per-ticket result, the audit-event count after write.

## Rollback Considerations

- **Per-ticket revert** — clearing a ticket's `Policy:` reverts the ticket to today's behavior. No data loss; no migration.
- **Feature revert** — removing the `Policy:` field from the schema reverts all tickets to today's behavior. The `policy_write` audit events remain in the log (which is append-only), but the state machine stops honoring them. The implementer writes this as a separate "feature flag" toggle in code, so the rollback is a one-line guard change.
- **Verb deprecation** — `dsf policy show` survives a feature revert (it always reads the field, defaulting to `<unset>`). `apply` and `remove` are no-ops without the schema field.
- **No data migration** — the feature adds optional fields. Removing the fields is a no-op for existing tickets.

## Applicable ADRs

- **ADR-0005** (Phase 1 main path only) — relevant. This feature ships in Phase 1; no `blocked` transitions involved.
- **ADR-0013** (spec-ticket-chain coherence) — relevant. Each ticket's `**Source:**` is the durable design; refine lifts from it.
- **ADR-0014** (single AC source of truth) — relevant. ACs are lifted from the plan; refine does not author new ones.
- **ADR-0016** (18-section spec template) — relevant. This spec follows the template.
- **ADR-0018** (thin-ticket source pointer) — relevant. The tickets carry `**Source:**` and refine follows the pointer.
- **ADR-0020** (spec.md rename + auto-chain + T06 fast-forward) — relevant. The destination is `spec.md`, the dispatch's T06 arm may fast-forward.
- **ADR-0023** (dsf-ci policy surface) — relevant as a reference for the deferred CI policy work; this feature does not change CI but interacts with its gaps.
- **ADR-0024** (dsf-verify policy surface) — relevant as a reference for the deferred verify policy work.
- **ADR-0025** (ticket-policy auto-merge and auto-approve) — the design ADR for this feature. Authoritative.

## Open Questions

1. **`Policy-Set-By:` audit field.** The `remove` verb refuses to clear a manually-set policy without `--force`. The manual/auto distinction is a new audit field. First cut may refuse every overwrite; the manual/auto distinction ships in a follow-up if the friction is real.
2. **Self-assessment "clean" threshold.** The `risk_count` threshold that defines "clean" is a tuning call. Default: implementer picks a reasonable number (e.g., 3) and documents it. Future tuning is a constant change.
3. **`dsf policy show` output format.** Markdown table or JSON? First cut: implementer picks the format that matches the existing TUI conventions in `lib/engine/verbs/tui.ts`.
4. **State-machine transition log seam.** The auto-fire path needs an audit-event annotation seam. The exact location (in `findLegalTransition` vs. in the orchestrator's transition logic) is an implementer call. Open item for ticket 03.

## Changelog

### [1.0.0] 2026-10-06

**Summary:** Initial spec written for the auto-policy feature. Covers ticket 01 (envelope schema), 02 (refine self-assessment), 03 (state-machine conditional gates), and 04 (bulk verb).
**Affected sections:** problem_statement, proposed_solution, out_of_scope, user_stories, functional_requirements, non_functional_requirements, testing_strategy, testable_acceptance_criteria, edge_cases, error_handling_requirements, external_dependencies, codebase_anchors, data_and_migration_considerations, security_and_privacy_considerations, observability_requirements, rollback_considerations, applicable_adrs, open_questions.
**Research:** context7=0, web_search=0, anchors=9.
**Trigger:** T06 initial spec.
