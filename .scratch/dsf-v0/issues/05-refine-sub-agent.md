# 05: Refine Sub-agent

**What to build:** A `ready-to-spec` ticket is dispatched to the Refine Sub-agent, which produces a durable specification (problem, goals, non-goals, requirements, acceptance criteria, edge cases, ADRs, open questions). The Orchestrator transitions the ticket to `spec-awaiting-human` and pauses for explicit human refinement approval via opencode's question tool. On approval, the ticket transitions to `ready-to-implement` with the approval recorded in `## Audit`. On "request changes," the ticket returns to `ready-to-spec`.

**Blocked by:** 03 (testable with stub Triage)

**Status:** ready-for-agent

- [ ] `agents/dsf-refine.md` exists with prompt + tool allowlist (`read`, `write` for spec files only, `glob`, `grep`)
- [ ] `skills/refine/SKILL.md` exists, distilled from matt-pocock's `idea-spec` / `user-story-spec` and adapted to produce the 13-element spec template
- [ ] Orchestrator dispatches to Refine on `ready-to-spec` tickets
- [ ] Refine produces a spec with: problem statement, goals and non-goals, user or system behavior, functional requirements, non-functional requirements, testable acceptance criteria, edge cases, error-handling requirements, dependencies, data and migration considerations, security and privacy considerations, observability requirements, rollback considerations, applicable ADRs, open questions
- [ ] Acceptance criteria are specific, observable, and testable
- [ ] Spec file identifies its version and the exact acceptance-criteria version it carries
- [ ] Orchestrator transitions the ticket to `spec-awaiting-human` and pauses for explicit human approval
- [ ] On human `approve_refinement` decision → `ready-to-implement` with the approval recorded in `## Audit` referencing the exact spec and acceptance-criteria versions
- [ ] On human `request_changes` decision → `ready-to-spec` for revision
- [ ] Demo: ticket at `ready-to-spec` → spec produced → `spec-awaiting-human` → human approves via question tool → `ready-to-implement` with full audit chain
