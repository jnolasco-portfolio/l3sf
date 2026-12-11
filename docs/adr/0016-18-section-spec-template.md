---
status: accepted
---

# 18-section spec template replaces 15-section template

The `lib/refine-analysis.ts` 15-section spec template is replaced by an 18-section template that `l3sf-to-spec` writes inline in the ticket body. Two sections are renamed for clarity (`solution` → `proposed_solution`, `dependencies` → `external_dependencies`); three sections are added (`user_stories`, `testing_strategy`, `codebase_anchors`). The 7→15 structural lift documented in ADR-0013 is retired — to-spec writes the 18 sections directly, refine lifts them as a one-pass copy. ADR-0013 is superseded.

## Context

L3SF targets free / local LLM models operating in 128k contexts. The 7→15 lift (ADR-0013) was designed for frontier-model fluency: it required the model to handle two structural transforms — fan-in (User Stories + Implementation Decisions → Functional Requirements) and fan-out (Testing Decisions → NFR + AC) — that smaller models mangle. Smaller models lose coherence on folds; they produce thinner content when asked to merge two source sections into one durable section.

Three specific failures drove this ADR:

1. **Fold friction.** Fan-in / fan-out mappings are exactly the kind of structural transforms frontier models handle in one pass and free models skip or invert.
2. **Vague section names.** `solution` (could mean "approach", "design", "implementation sketch") and `dependencies` (could mean libraries, modules, files) confuse smaller models on what content belongs where.
3. **No typed home for research findings.** Library IDs, codebase anchors, and ADR-compliance notes need their own sections; the 15-section template forced them into existing sections where they were inconsistently scoped.

## Decision

Adopt an 18-section spec template.

### Renames (2)

| Old | New | Reason |
|---|---|---|
| `solution` | `proposed_solution` | Disambiguates from "implementation" or "design" — clarifies this is the high-level approach |
| `dependencies` | `external_dependencies` | Splits external library surface from internal codebase anchors (ADR-0017's research phase produces both) |

The ADR-0013 renames (`goals_and_non_goals` → `out_of_scope`, `user_or_system_behavior` → `solution`) are retained. The latter is itself further renamed to `proposed_solution` by this ADR.

### Additions (3)

| Section | Source |
|---|---|
| `user_stories` | Extracted from `functional_requirements`. Smaller models produce thinner user stories when buried inside system capabilities. |
| `testing_strategy` | Extracted from the testing-decisions fold (ADR-0013 → NFR + AC). Testing approach is distinct from acceptance criteria. |
| `codebase_anchors` | New. From `l3sf-research` (ADR-0017). Typed home for repo files / modules a ticket touches. |

### Final 18 sections (template order)

1. `problem_statement` — Problem Statement
2. `proposed_solution` — Proposed Solution
3. `out_of_scope` — Out of Scope
4. `user_stories` — User Stories
5. `functional_requirements` — Functional Requirements
6. `non_functional_requirements` — Non-Functional Requirements
7. `testing_strategy` — Testing Strategy
8. `testable_acceptance_criteria` — Testable Acceptance Criteria
9. `edge_cases` — Edge Cases
10. `error_handling_requirements` — Error-Handling Requirements
11. `external_dependencies` — External Dependencies
12. `codebase_anchors` — Codebase Anchors
13. `data_and_migration_considerations` — Data and Migration Considerations
14. `security_and_privacy_considerations` — Security and Privacy Considerations
15. `observability_requirements` — Observability Requirements
16. `rollback_considerations` — Rollback Considerations
17. `applicable_adrs` — Applicable ADRs
18. `open_questions` — Open Questions

### l3sf-to-spec writes 18 inline (Q1-B contract)

`l3sf-to-spec` writes all 18 sections in the ticket body under `## Spec`:

- **Content where the conversation grounds the section** — written normally.
- **`TBD — to be filled by refine: <one-line question>`** where the conversation is silent.

The fold steps from ADR-0013 vanish. Refine no longer derives 18 sections from a 7-section source; it lifts what to-spec wrote (via `body-lift`) or what the parent spec contains (via `source-pointer-lift`, ADR-0018) and copies it forward as the first draft.

## Consequences

- **`SPEC_ELEMENTS` grows from 15 to 18 entries.** `lib/refine-analysis.ts` schema updated.
- **`SPEC_SECTION_HEADINGS` updates two heading strings** (`solution` → `proposed_solution`, `dependencies` → `external_dependencies`) and adds three new section headings (`user_stories`, `testing_strategy`, `codebase_anchors`).
- **ADR-0013 retired.** Its 7→15 mapping table is no longer needed; its T07 refusal rule carries forward, refined by ADR-0018 to accept `**Source:**` as a valid source surface.
- **l3sf-refine's procedure simplifies**: lift (one-pass copy of 18 sections) → research (ADR-0017) → write spec.md → emit T06/T07.
- **Ticket body size grows** for to-spec tickets when the conversation is rich (~3-10 KB). to-tickets tickets are unaffected (Y-shape, ADR-0018).
- **No new state, no new transitions, no new dispatch entries.** State machine is unchanged.
- **Glossary additions** (light scope, separate commits): `codebase anchors`, `testing strategy`, plus terminology clarifications for `proposed_solution` and `external_dependencies`.

## Considered alternatives

- **Keep the 15-section template; fold in research findings.** Rejected: smaller models benefit more from explicit structure than from flexibility. Fold cases (testing-decisions → NFR + AC) are exactly the failure mode this ADR targets.
- **17 sections (add one) or 19 sections (add more).** Rejected: 18 is the upper bound smaller models hold under context pressure. 19+ breaks coherence; 17 leaves the testing-strategy / user-stories split unaddressed.
- **Rename fewer sections.** Rejected: `solution` is overloaded; `dependencies` is vague. Both renames address concrete model failure modes.
- **Add `user_stories` but keep `functional_requirements` unchanged.** Rejected: the fold case (User Stories + Implementation Decisions → Functional Requirements) is the primary failure mode this ADR targets.
- **Add the new sections but keep the old names alongside.** Rejected: dual names create ambiguity; smaller models pattern-match against section names and produce worse output when two headings compete for the same content.

## Future

- **Section evolution is additive.** New sections may be added; existing sections should not be removed until the deferred-scope review.
- **Per-section provenance markers** may expand: `_(lifted)_`, `_(refined)_`, `_(appended)_`, `_(dropped)_` (existing, ADR-0014) plus `_(researched)_` (ADR-0017) and `_(lifted-from-source)_` (ADR-0018).

## Supersedes

- **ADR-0013** — spec-ticket chain coherence. The 7→15 fold is replaced by inline 18-section authoring. The T07 refusal rule carries forward, refined by ADR-0018.