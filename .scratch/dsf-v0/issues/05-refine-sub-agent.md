# 05: Refine Sub-agent

**What to build:** A `ready-to-spec` ticket is dispatched to the Refine Sub-agent, which produces a durable specification (problem, goals, non-goals, requirements, acceptance criteria, edge cases, ADRs, open questions). The Orchestrator transitions the ticket to `spec-awaiting-human` and pauses for explicit human refinement approval via opencode's question tool. On approval, the ticket transitions to `ready-to-implement` with the approval recorded in `## Audit`. On "request changes," the ticket returns to `ready-to-spec`.

**Blocked by:** 03 (testable with stub Triage)

**Status:** ready-for-agent

- [x] `agents/dsf-refine.md` exists with prompt + tool allowlist (`read`, `write` for spec files only, `glob`, `grep`)
- [x] `skills/refine/SKILL.md` exists, distilled from matt-pocock's `idea-spec` / `user-story-spec` and adapted to produce the 15-element spec template
- [x] Orchestrator dispatches to Refine on `ready-to-spec` tickets
- [x] Refine produces a spec with: problem statement, goals and non-goals, user or system behavior, functional requirements, non-functional requirements, testable acceptance criteria, edge cases, error-handling requirements, dependencies, data and migration considerations, security and privacy considerations, observability requirements, rollback considerations, applicable ADRs, open questions
- [x] Acceptance criteria are specific, observable, and testable
- [x] Spec file identifies its version and the exact acceptance-criteria version it carries
- [x] Orchestrator transitions the ticket to `spec-awaiting-human` and pauses for explicit human approval
- [x] On human `approve_refinement` decision → `ready-to-implement` with the approval recorded in `## Audit` referencing the exact spec and acceptance-criteria versions
- [x] On human `request_changes` decision → `ready-to-spec` for revision
- [x] Demo: ticket at `ready-to-spec` → spec produced → `spec-awaiting-human` → human approves via question tool → `ready-to-implement` with full audit chain

## Implementation summary

- `lib/refine-analysis.ts` — the 15-element spec template (`SPEC_ELEMENTS`) with canonical `## ` headings (`SPEC_SECTION_HEADINGS`), the `RefineAnalysis` schema, the `RefineApproval` human-decision schema (`approve_refinement | request_changes | reject`), plus validators and builders. `missingSpecElements` is the guard the Orchestrator uses to refuse an incomplete T06.
- `lib/refine-spec.ts` — `parseRefineSpec` (frontmatter `spec_version`/`acceptance_criteria_version` + heading-scan for template coverage) and `specMetadataMatches`, which the Orchestrator runs against the file Refine claims before dispatching.
- `lib/agent-result.ts` — envelope extended with two required-null fields: `refine_analysis` (`RefineAnalysis | null`) and `refine_approval` (`RefineApproval | null`), validated on the wire (absent → `null`).
- `lib/orchestrator-decide.ts` — two new guard blocks. Step 9c (T06): requires a populated `refine_analysis` with non-empty versions and all 15 elements. Step 9d (T08/T09/T10): requires a populated `refine_approval` whose `decision` matches the transition and whose versions are non-empty. The T03 guard stays at step 9b.
- `agents/dsf-refine.md` — Refine Sub-agent prompt with tool allowlist (`read`, `glob`, `grep`, `write` restricted to the spec file), and an explicit T07 (`needs-info`) escape for under-specified requests.
- `agents/dsf-orchestrator.md` — "On a request" steps 4–7 now dispatch Refine on `ready-to-spec`, verify the claimed spec file with `specMetadataMatches`, transition to `spec-awaiting-human` and pause, then run the human approval gate (`approve_refinement` → T08, `request_changes` → T09, `reject` → T10).
- `skills/refine/SKILL.md` — distilled from matt-pocock's `idea-spec` / `user-story-spec`: the 15-section template, versioning rules, honest acceptance criteria, and the human-approval gate.
- Spec file location: `.scratch/<feature>/spec.md`, per `docs/adr/0004` (spec files tracked, runtime state gitignored).

## Test layout

- `tests/refine-analysis.test.ts` — 22 tests: template completeness, `RefineAnalysis`/`RefineApproval` schema validation, builders, `missingSpecElements`.
- `tests/refine-spec.test.ts` — 11 tests: frontmatter parsing, section scanning, `specMetadataMatches`, malformed input.
- `tests/orchestrator-decide.test.ts` — extended from 34 → 45 tests: T06/T08 accepted only with populated refine blocks; missing/incomplete/versionless refine proposals rejected; T09 `request_changes` and T10 `reject` accepted with matching decisions; the T08 audit event records the exact spec/ac versions regardless of reason wording.
- `tests/refine-transitions.test.ts` — 4 smoke tests: full chain `ready-to-spec → T06 spec-awaiting-human → T08 ready-to-implement` with the spec file written, parsed, and matched, and audit `[T02, T06, T08]` (versions bound into the audit by the gate, not the envelope); `request_changes` → T09 back to `ready-to-spec`; `needs-info` escape → T07; T06 without `refine_analysis` rejected leaving state unchanged.
- `tests/agent-result.test.ts` — extended: `refine_analysis`/`refine_approval` accepted, absent→null, invalid rejected.

Total: 248 tests, all passing. Typecheck clean.
