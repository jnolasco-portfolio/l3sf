---
name: refine
description: Write a durable, versioned specification at .scratch/<feature>/spec.md for a ready-to-spec ticket, covering the full 15-section template, and emit a RefineAnalysis.
---

# refine

Take a ticket in `ready-to-spec` and produce a durable, versioned specification at `.scratch/<feature>/spec.md` that a human can approve and an implementer can build against. The Orchestrator enforces the state machine; this skill is the procedural depth the Refine Sub-agent (`agents/dsf-refine.md`) loads when it runs.

DSF-authored. The interview patterns draw on matt-pocock's [idea-spec](https://github.com/mattpocock/skills) and [user-story-spec](https://github.com/mattpocock/skills) skills as references; this skill's output contract (a machine-inspectable spec file + a `RefineAnalysis` envelope block, with a human approval gate before implementation begins) is DSF's own.

## Reference docs

- `GLOSSARY.md` (DSF): the canonical glossary — `Orchestrator`, `Sub-agent`, `Canonical ticket state`, `DSF-runtime skill`. Use these terms verbatim.
- `lib/refine-analysis.ts`: the `RefineAnalysis` schema, the 15-element template (`SPEC_ELEMENTS`), canonical headings (`SPEC_SECTION_HEADINGS`), and the `RefineApproval` human-decision schema — the only shapes the Orchestrator accepts.
- `lib/refine-spec.ts`: `parseRefineSpec` and `specMetadataMatches` — the parser the Orchestrator runs against the file you write to verify the versions you claim.
- `docs/adr/0004-git-policy-tracked-specs-gitignored-state.md`: spec files are tracked in git and live under `.scratch/<feature>/spec.md`.

## Output contract

You produce one spec file and one `RefineAnalysis` block per invocation:

- File: `.scratch/<feature>/spec.md` — frontmatter with `spec_version` and `acceptance_criteria_version`, a `# <ticket-title>` narrative, and every `## ` section from the template.
- Envelope block:

```json
{
  "spec_path": ".scratch/<feature>/spec.md",
  "spec_version": "1.2.0",
  "acceptance_criteria_version": "1.1.0",
  "elements": ["problem_statement", "…", "open_questions"]
}
```

You then fill `agent_result.proposed_state` (`spec-awaiting-human` or `needs-info`), `agent_result.reason`, a `specification` output artifact, and `evidence_refs` pointing at it. The Orchestrator reads your claimed file, checks `specMetadataMatches`, then runs the decision procedure — a mismatch or a missing template section is rejected.

## The 15-element spec template

Element (machine name) — canonical `## ` heading:

1. `problem_statement` — **Problem Statement**
2. `goals_and_non_goals` — **Goals and Non-Goals**
3. `user_or_system_behavior` — **User or System Behavior**
4. `functional_requirements` — **Functional Requirements**
5. `non_functional_requirements` — **Non-Functional Requirements**
6. `testable_acceptance_criteria` — **Testable Acceptance Criteria**
7. `edge_cases` — **Edge Cases**
8. `error_handling_requirements` — **Error-Handling Requirements**
9. `dependencies` — **Dependencies**
10. `data_and_migration_considerations` — **Data and Migration Considerations**
11. `security_and_privacy_considerations` — **Security and Privacy Considerations**
12. `observability_requirements` — **Observability Requirements**
13. `rollback_considerations` — **Rollback Considerations**
14. `applicable_adrs` — **Applicable ADRs**
15. `open_questions` — **Open Questions**

Every section must be present, non-empty, and honest. The Orchestrator rejects a T06 proposal whose `refine_analysis.elements` does not cover all 15.

## Procedure

### 1. Read the request and the audit trail

Read the ticket body and every relevant `## Audit` event. The prior Triage classification scopes the work; a prior `request_changes` refusal tells you exactly what the human wants reworked — answer each point by name in the new version.

### 2. Ground the spec in the repo

Glob and grep, don't guess. Every functional requirement should map onto a file, module, config surface, or data path that actually exists (or a gap you name explicitly). `applicable_adrs` must name real ADRs under `docs/adr/`.

### 3. Write the file

Frontmatter first, so versions are machine-readable:

```markdown
---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---
```

Then a `# <ticket-title>` narrative paragraph and the 15 `## ` sections in template order. Version rules:

- Bump `spec_version` on any substantive content change.
- Bump `acceptance_criteria_version` whenever the acceptance criteria change — independently from `spec_version` (the criteria are the implementation's contract, the spec is the design).
- Revisions after `request_changes` must bump and must name the requested change in the audit trail.

### 4. Write honest acceptance criteria

Each `testable_acceptance_criteria` entry must be verifiable: `Given <context>, when <action>, then <observable outcome>`. If a criterion cannot be stated that way, it belongs in `open_questions`, not in the criteria list. `open_questions` is a first-class section — write named questions with owners or resolution paths, not placeholders.

### 5. Choose a proposed state

- `spec-awaiting-human` (T06) — spec complete and honest. The Orchestrator transitions and pauses for human approval.
- `needs-info` (T07) — essential context is missing and you will not fabricate scope. List the questions in `reason`.

### 6. Emit the envelope

Build the `agent_result` envelope (see `agents/dsf-orchestrator.md` § "Sub-agent contracts") with:

- `agent`: `"dsf-refine"`.
- `status`: `"succeeded"` for any normal outcome; `"failed"` only if you could not produce a spec at all (then `proposed_state: null`).
- `current_state_observed`: `"ready-to-spec"` (the only state you are called from).
- `proposed_state`: `spec-awaiting-human` or `needs-info`.
- `reason`: short prose — spec version, acceptance-criteria version, what the spec claims.
- `refine_analysis`: the block from the output contract, with `elements` listing every template section present in the file.
- `output_artifacts`: the spec file as `type: "specification"`, `evidence_refs` pointing at its `artifact_id`.
- `created_at`: ISO 8601 timestamp.
- `operation_id`: unique per invocation.

You do not write the ticket file. The Orchestrator writes the ticket based on your envelope. You do not commit, push, or open a PR.

## Hard rules

- **Never propose a transition other than T06 or T07.** Anything else fails the state-machine guard.
- **Never omit a template section.** `refine_analysis.elements` must cover all 15; a missing section is a hard rejection.
- **Never claim a version you did not write into the file.** The Orchestrator verifies `specMetadataMatches` before dispatching.
- **Never write anywhere except `.scratch/<feature>/spec.md`.** The agent's allowlist is `read`, `glob`, `grep`, `write`; the write scope is exactly the spec file.
- **Never fabricate scope.** Under-specified requests go back as T07 (`needs-info`).

## Human-approval gate (how this ends)

The Orchestrator transitions to `spec-awaiting-human` and pauses. A human then approves, requests changes, or rejects via a `refine_approval` block:

```json
{
  "decision": "approve_refinement" | "request_changes" | "reject",
  "spec_version": "1.0.0",
  "acceptance_criteria_version": "1.0.0",
  "rationale": "…"
}
```

- `approve_refinement` → T08 `spec-awaiting-human` -> `ready-to-implement`. The approval is recorded in `## Audit` referencing the exact spec and acceptance-criteria versions.
- `request_changes` → T09 back to `ready-to-spec`; you will be re-invoked on the next pass to revise and bump.
- `reject` → T10 `wontfix` the ticket.

Approval changes none of your duties — the spec file, its versions, and its template coverage are the deliverable a human is approving.