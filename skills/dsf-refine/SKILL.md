---
name: refine
description: Refine a `ready-to-spec` ticket into a versioned `.scratch/<feature>/spec.md` (all 18 sections) and emit a `RefineAnalysis`. Triggers: ticket enters `ready-to-spec`, or human returns T09 `request_changes`.
---

# refine

Take a ticket in `ready-to-spec` and produce a durable, versioned specification at `.scratch/<feature>/spec.md` that a human can approve and an implementer can build against. The Orchestrator enforces the state machine; this skill is the procedural depth the Refine Sub-agent (`agents/dsf-refine.md`) loads when it runs.

## Reference

- `GLOSSARY.md` (DSF): the canonical glossary — `Orchestrator`, `Sub-agent`, `Canonical ticket state`, `DSF-runtime skill`. Use these terms verbatim.
- `lib/refine-analysis.ts`: the `RefineAnalysis` schema, the 18-element template (`SPEC_ELEMENTS`), canonical headings (`SPEC_SECTION_HEADINGS`), and the `RefineApproval` human-decision schema.
- `lib/refine-spec.ts`: `parseRefineSpec` and `specMetadataMatches` — the parser the Orchestrator runs against the file you write to verify the versions you claim.
- `docs/adr/`: spec and ADR guidance (`0004`, `0014`, `0015`, `0016`, `0017`, `0018`, `0019`, `0020`, `0025`).
- `envelope.md` (this folder): emit-time reference — envelope shape, self-assessment rules, changelog format, AC markers.

## The 18-element spec template

1. `problem_statement` — **Problem Statement**
2. `proposed_solution` — **Proposed Solution**
3. `out_of_scope` — **Out of Scope**
4. `user_stories` — **User Stories**
5. `functional_requirements` — **Functional Requirements**
6. `non_functional_requirements` — **Non-Functional Requirements**
7. `testing_strategy` — **Testing Strategy**
8. `testable_acceptance_criteria` — **Testable Acceptance Criteria**
9. `edge_cases` — **Edge Cases**
10. `error_handling_requirements` — **Error-Handling Requirements**
11. `external_dependencies` — **External Dependencies**
12. `codebase_anchors` — **Codebase Anchors**
13. `data_and_migration_considerations` — **Data and Migration Considerations**
14. `security_and_privacy_considerations` — **Security and Privacy Considerations**
15. `observability_requirements` — **Observability Requirements**
16. `rollback_considerations` — **Rollback Considerations**
17. `applicable_adrs` — **Applicable ADRs**
18. `open_questions` — **Open Questions**

Every section must be present, non-empty, and honest. The Orchestrator rejects a T06 proposal whose `refine_analysis.elements` does not cover all 18.

## Preconditions

Before step 4 (research phase), verify the current harness exposes the engine tool surface this skill depends on:

- **`skill_run`** — required to invoke `dsf-research`.

If the precondition check fails, refuse with a single sentence naming the missing tool and pointing at the engine invocation path (`dsf run --prompt <text>` or `dsf tui`). Do not hand-execute the research phase; do not produce `spec.md` from this skill when the engine surface is absent. See `docs/agents/off-engine-skill-contract.md`.

## Standalone contract (off-engine invocation)

When invoked outside `dsf run` / `dsf tui` — i.e. by a generic agent harness that lacks the engine tool surface — this skill's contract is deliberately reduced:

- Does **not** auto-invoke `dsf-research`. The research phase is skipped; spec.md's `**Research:**` provenance line is either omitted or carries an explicit `context7=0, web_search=0, anchors=N` marker that names the absence.
- Does **not** produce `spec.md`. The durable spec is an Engine output; off-engine writes cannot carry its provenance (T06 transition, refine envelope, `regenerateAcceptanceChecklist`).
- If the ticket carries `**Research: false**`, the same contract applies — research opt-out is the source-content-only path; it does not exempt this skill from the engine tool surface requirement.
- An off-engine consumer that wants the durable spec must use `dsf run --prompt` or `dsf tui`.

## Procedure

### 1. Read the request and the audit trail

Read the ticket body and every relevant `## Audit` event. The prior Triage classification scopes the work; a prior `request_changes` refusal tells you exactly what the human wants reworked — answer each point by name in the new version.

### 2. Resolve the lift path

Two lift paths exist (ADR-0018). Choose the right one before reading content:

| Path | Trigger | Source of 18 sections |
|---|---|---|
| `body-lift` | Ticket has `## Spec` block with 18 sections (to-spec-origin ticket) | ticket body |
| `source-pointer-lift` | Ticket has `**Source:** <path>` field (to-tickets-origin ticket) | file at `**Source:**` (`.scratch/<feature>/intent.md` in the dsf-to-spec chain, ADR-0020) |

If neither surface is present, return T07 (`needs-info`) immediately. The reason in the envelope must name the missing surface:

> Ticket has no source content to lift. Attach a `## Spec` block (problem statement, solution, user stories, out-of-scope) or a `**Source:**` field pointing at a parent spec before refine can proceed. Tickets from `dsf-to-spec` include a `## Spec` block; tickets from `dsf-to-tickets` include a `**Source:**` field.

This rule exists so the spec.md always has a known provenance and the chain (to-spec / to-tickets → refine) is never silently bypassed.

### 3. Lift source content (one-pass copy)

For each of the 18 sections, copy the source content into the section as the first draft. Subsequent steps refine that draft.

- **`body-lift`**: read the 18 sections from the ticket's `## Spec` block directly. No fold; section N in the ticket maps to section N in spec.md.
- **`source-pointer-lift`**: open the file at `**Source:**`, read its 18 sections directly. Same one-pass mapping. In the dsf-to-spec chain the file is `intent.md`; refine copies content from `intent.md` to `spec.md`.

If a source section is present but empty, mark the corresponding target section `TBD — to be derived` and continue.

### 4. Run the research phase (ADR-0017)

Call `skill_run('dsf-research', { ticket_id, feature, sections: [...18 section names...] })`. The research sub-skill returns a `ResearchArtifact` envelope:

- `external_dependencies` → `## External Dependencies`
- `codebase_anchors` → `## Codebase Anchors`
- `recommendations` → merged into `## Proposed Solution` with `_(researched)_` provenance marker
- `adr_compliance` → merged into `## Applicable ADRs`

If the ticket carries a `**Research: false**` opt-out flag, skip this phase and rely on the source content alone.

If `skill_run('dsf-research')` returns blocked or fails, the refine pass emits T07 (`needs-info`) with a reason naming the research failure.

### 5. Ground the spec in the repo

Glob and grep, don't guess. Every functional requirement should map onto a file, module, config surface, or data path that actually exists (or a gap you name explicitly). `applicable_adrs` must name real ADRs under `docs/adr/`.

### 6. Write the file

Frontmatter first:

```markdown
---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
iter: "1"
---
```

`iter` is the T06 round count: 1 for the first T06 dispatch, 2 for a T09 re-dispatch. Set by `RunAgentInput.currentIter` in the dispatch; the emit node stamps it onto the frontmatter so the spec-probe seam can match the on-disk file's iter against the dispatch's current iter on a subsequent T06. When the dispatch did not pass a current iter, the emit falls back to the iter already in the existing spec.md (re-refine of a previously-written spec preserves the round count) and finally defaults to "1".

Then a `# <ticket-title>` narrative paragraph and the 18 `## ` sections in template order. Version rules:

- Bump `spec_version` on any substantive content change.
- Bump `acceptance_criteria_version` whenever the acceptance criteria change — independently from `spec_version`.
- Revisions after `request_changes` must bump and must name the requested change in the audit trail.

Append a changelog entry to the file's `## Changelog` section using `appendChangelogEntry` in `lib/refine-spec.ts`. First T06 writes an entry even if the spec is empty. See `envelope.md` § "changelog entry format" for the full shape.

### 7. Write honest acceptance criteria

Each `testable_acceptance_criteria` entry must be verifiable: `Given <context>, when <action>, then <observable outcome>`. If a criterion cannot be stated that way, it belongs in `open_questions`, not in the criteria list. `open_questions` is a first-class section — write named questions with owners or resolution paths, not placeholders.

**Per-AC provenance (ADR-0014 / Position D).** Refine is a quality gate, not a courier. For every criterion in `## Testable Acceptance Criteria`:

- **Lift verbatim by default.** If the source AC (from ticket body or parent spec) is clear and testable, copy it as-is. Mark the line with `_(lifted)_`.
- **Tighten wording when needed.** When the source is ambiguous, contains a typo, or breaks the Given/When/Then shape, rewrite the criterion. Mark the line with `_(refined)_` and preserve the original wording in `## Source notes`.
- **Flag missing coverage in `open_questions`.** When the source produced no AC for an edge case the spec obviously needs, write the question into `open_questions` and let the human gate decide. **Refine never adds ACs directly to `## Testable Acceptance Criteria`.**
- **Drop an AC only on T09.** Dropping an AC the source produced is allowed during a request_changes round (T09). Mark the line with `_(dropped)_` and note the drop in `## Source notes`. Dropped ACs render to the body checklist's `### Dropped` subsection; the implementer's checked marks on a dropped item survive the render so in-flight work is not lost.

Use `_(<tag>)_` markers from `lib/refine-analysis.ts:ACCEPTANCE_CRITERION_MARKER_PATTERN` (`lifted`, `refined`, `appended`, `dropped`, `lifted-from-source`, `researched`). The render strips markers from the body checklist but keeps them in spec.md and in `## Source notes`.

### 8. Choose a proposed state

- `spec-awaiting-human` (T06) — spec complete and honest. The Orchestrator transitions and pauses for human approval.
- `needs-info` (T07) — essential context is missing and you will not fabricate scope. List the questions in `reason`.

### 9. Emit the envelope

The refine pass is complete when the envelope is emitted and contains:

- `proposed_state`: `spec-awaiting-human` (T06) or `needs-info` (T07).
- `refine_analysis.spec_version` and `acceptance_criteria_version` matching what the file contains.
- `refine_analysis.elements` covering all 18 sections.
- `refine_analysis.self_assessment` with `scope`, `ac_coverage`, `adr_refs`, `glossary_terms`, `risks`, `risk_count`.
- Per-AC refinement `note` events for every AC marked `_(refined)_` (see `envelope.md`).
- A per-ticket `applicable_adrs` `note` event with `narrowing_rationale` (see `envelope.md`).
- `output_artifacts` containing the spec with `type: "specification"`.

Field shape and validation: `envelope.md`. You do not write the ticket file, commit, push, or open a PR. The Orchestrator runs the T06 → T08 decision procedure.

## Hard rules

- Transition to T06 or T07 only. Anything else fails the state-machine guard.
- Claim only versions written into the file. The Orchestrator verifies `specMetadataMatches` before dispatching.
- Write only to `.scratch/<feature>/spec.md`. The agent's allowlist is `read`, `glob`, `grep`, `write`, `skill_run`.
- Precondition refusal: When `skill_run` is not exposed by the current harness, refuse before the research phase with a single sentence naming the missing tool and pointing at `dsf run --prompt <text>` / `dsf tui`. Do not hand-execute research; do not write `spec.md` from this skill.