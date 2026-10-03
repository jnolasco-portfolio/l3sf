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
2. `goals_and_non_goals` — **Out of Scope**
3. `user_or_system_behavior` — **Solution**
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

### 2. Lift source content from the ticket body

When the ticket body carries a `## Spec` block (written by `dsf-to-spec`) and/or a `## DSF Supplement` block, lift that content into the 15 sections as the first draft. The ticket is the upstream of the spec; the spec is the durable form. Apply the mapping verbatim — the source content is folded into the 15 sections, not paraphrased away.

**Source-present mapping:**

| Source location | → | Spec.md section (machine name) |
| --- | --- | --- |
| `## Spec` → `### Problem Statement` | → | `problem_statement` |
| `## Spec` → `### Out of Scope` | → | `goals_and_non_goals` |
| `## Spec` → `### Solution` | → | `user_or_system_behavior` |
| `## Spec` → `### User Stories` + `### Implementation Decisions` | → | `functional_requirements` (fold) |
| `## Spec` → `### Testing Decisions` | → | `non_functional_requirements` + `testable_acceptance_criteria` (fan-out) |
| `## DSF Supplement` → `### Acceptance Criteria` | → | `testable_acceptance_criteria` (verify testability) |
| `## DSF Supplement` → `### Open Questions` | → | `open_questions` |
| `## DSF Supplement` → `### Dependencies` | → | `dependencies` |
| `## DSF Supplement` → `### Edge Cases` | → | `edge_cases` |
| `## DSF Supplement` → `### Error Handling Requirements` | → | `error_handling_requirements` |
| `## DSF Supplement` → `### Security and Privacy Considerations` | → | `security_and_privacy_considerations` |
| `## DSF Supplement` → `### Observability Requirements` | → | `observability_requirements` |
| `## DSF Supplement` → `### Rollback Considerations` | → | `rollback_considerations` |
| `## DSF Supplement` → `### Applicable ADRs` | → | `applicable_adrs` |
| `## DSF Supplement` → `### Data and Migration Considerations` | → | `data_and_migration_considerations` |
| `## Spec` → `### Further Notes` | → | preserved verbatim under `## Source notes` appendix |

**Behavior:**

- For each of the 15 sections, if a source section maps to it, copy the source content into the section as the first draft. Subsequent steps refine that draft.
- If a source section is present but empty, mark the corresponding target section `TBD — to be derived` and continue.
- If a source section's content cannot be stated testably (e.g., a `### Acceptance Criteria` entry that does not read as `Given <context>, when <action>, then <observable outcome>`), the entry moves to `open_questions` rather than `testable_acceptance_criteria`; note the relocation in the spec's `## Source notes` appendix.
- `Further Notes` content is preserved verbatim under a `## Source notes` appendix at the bottom of `spec.md`. The 15 required sections stay clean; the source trail is auditable.

**Source-absent (refuse):**

If the ticket body has **neither** a `## Spec` block **nor** a `## DSF Supplement` block, return T07 (`needs-info`) immediately. Do not derive the 15 sections from the conversation alone. The reason in the envelope must name the missing surface:

> Ticket has no source content to lift. Attach a `## Spec` block (problem statement, solution, user stories, out-of-scope) or a `## DSF Supplement` block (acceptance criteria, dependencies, open questions) before refine can proceed. Tickets from `dsf-to-tickets` include a `## Spec` block in the published template; hand-written tickets must add one.

This rule exists so the spec.md always has a known provenance and the chain (to-spec → refine) is never silently bypassed.

### 3. Ground the spec in the repo

Glob and grep, don't guess. Every functional requirement should map onto a file, module, config surface, or data path that actually exists (or a gap you name explicitly). `applicable_adrs` must name real ADRs under `docs/adr/`.

### 4. Write the file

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

### 5. Write honest acceptance criteria

Each `testable_acceptance_criteria` entry must be verifiable: `Given <context>, when <action>, then <observable outcome>`. If a criterion cannot be stated that way, it belongs in `open_questions`, not in the criteria list. `open_questions` is a first-class section — write named questions with owners or resolution paths, not placeholders.

**Per-AC provenance (ADR-0014 / Position D).** Refine is a quality gate, not a courier. For every criterion in `## Testable Acceptance Criteria`:

- **Lift verbatim by default.** If the source `### Acceptance Criteria` from the `## DSF Supplement` is clear and testable, copy it as-is. Mark the line with `_(lifted)_`.
- **Tighten wording when needed.** When the source is ambiguous, contains a typo, or breaks the Given/When/Then shape, rewrite the criterion. Mark the line with `_(refined)_` and preserve the original wording in `## Source notes`. The original's verbatim text goes there so a reviewer can audit the edit.
- **Flag missing coverage in `open_questions`.** When the conversation produced no AC for an edge case the spec obviously needs (e.g., "the conversation said edge case X is out of scope — that's a non-goal, not an AC"), write the question into `open_questions` and let the human gate decide. **Refine never adds ACs directly to `## Testable Acceptance Criteria`.**
- **Drop an AC only on T09.** Dropping an AC the supplement produced is allowed during a request_changes round (T09). Mark the line with `_(dropped)_` and note the drop in `## Source notes`. Dropped ACs render to the body checklist's `### Dropped` subsection; the implementer's checked marks on a dropped item survive the render so in-flight work is not lost.

**Marker syntax** (machine-readable, defined in `lib/refine-analysis.ts`):

```
- [ ] Given X, when Y, then Z _(lifted)_
- [ ] Given A, when B, then C _(refined)_
- [ ] Given D, when E, then F _(appended)_
- [ ] Given G, when H, then I _(dropped)_
```

The marker is `_(<tag>)_` at the end of the line. The pattern is `ACCEPTANCE_CRITERION_MARKER_PATTERN` in `lib/refine-analysis.ts`. The render strips markers from the body checklist but keeps them in spec.md and in `## Source notes`.

### 6. Write the changelog entry

After writing spec.md, append a changelog entry to the file's `## Changelog` section. The entry records what changed, which versions were bumped, and why. Use `appendChangelogEntry` in `lib/refine-spec.ts` — it handles inserting the entry before existing ones (newest first) or creating the section when absent.

**Entry format:**

```markdown
### [1.0.0] 2026-10-02

**Summary:** Initial spec written for ticket 01.
**Affected sections:** problem_statement, functional_requirements, testable_acceptance_criteria, open_questions.
**Trigger:** T06 initial spec.
```

Fields:
- `**Summary:**` — one-line description of the change. Required when the spec content changed. Omit when only versions bumped without content change.
- `**Affected sections:**` — comma-separated list of `SPEC_ELEMENTS` keys that changed. Empty when no sections changed.
- `**Trigger:**` — what event triggered this revision. One of: `T06 initial spec`, `T09 request_changes`, `T08 approved`.

**Version rules:**
- `spec_version` bumps on any substantive content change to the spec (new sections, rewritten requirements, etc.).
- `acceptance_criteria_version` bumps independently when the AC list changes (new ACs added, wording tightened, ACs dropped).
- Both versions live in the frontmatter; the changelog entry records both so the version history is auditable.

**First T06 writes an entry even if the spec is empty.** An initial entry with `spec_version: "1.0.0"` anchors the version history. Subsequent revisions append new entries with bumped versions.

### 7. Choose a proposed state

- `spec-awaiting-human` (T06) — spec complete and honest. The Orchestrator transitions and pauses for human approval.
- `needs-info` (T07) — essential context is missing and you will not fabricate scope. List the questions in `reason`.

### 7. Emit the envelope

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
- **Per-refinement events (ADR-0014).** For every AC that carries a `_(refined)_` marker in spec.md, append a `note` event to the envelope's `audit_events` (or, if the envelope shape is fixed, surface them via `output_artifacts[].notes`):

  ```json
  {
    "type": "note",
    "actor": "dsf-refine",
    "action": "refine_acceptance_criterion",
    "criterion_index": 2,
    "from": "Given X, when Y, then Z",
    "to": "Given <context>, when <action>, then <outcome>",
    "spec_version": "1.0.0",
    "acceptance_criteria_version": "1.0.0"
  }
  ```

  The Engine writes a single `note` audit event recording the body-checklist render (`regenerateAcceptanceChecklist` in `lib/ticket-file.ts`); per-AC refinement events live alongside it in the spec's `## Source notes` appendix for the human reviewer to audit.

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