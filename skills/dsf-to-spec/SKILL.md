---
name: dsf-to-spec
display_name: To Spec
description: Turn the current conversation into a refined, durable spec at .scratch/<feature>/spec.md: no interview, just synthesis of what you already discussed. Writes .scratch/<feature>/intent.md as the user's draft, then auto-invokes dsf-refine to produce spec.md (ADR-0020). Tickets come later via /dsf-to-tickets with **Source:** pointing at the durable spec.md.
disable-model-invocation: true
---

This skill takes the current conversation context and codebase understanding and produces a spec. Do NOT interview the user; just synthesize what you already know.

The issue tracker and triage label vocabulary should have been provided to you. If not, tell the user to run `/dsf-setup-matt-pocock-skills`.

**Provenance:** a vendored, modified fork of matt-pocock's `to-spec` skill (upstream https://github.com/mattpocock/skills), customized for the DSF output path and template per the three DSF Adaptations below; not kept in sync with upstream, treat local edits as the source of truth.

## DSF Adaptation

The upstream `to-spec` publishes a bare spec issue with the `ready-for-agent` label. With the local-markdown tracker, DSF diverges on three points; together they are the contract for this skill.

- **Output**: the spec is written to `.scratch/<feature>/intent.md` (the user's interview draft), then `dsf-refine` is auto-invoked to produce the durable `.scratch/<feature>/spec.md`. The skill creates the feature directory if it doesn't exist. The draft has no `Status:` line, no `## Audit` block, no AC checklist in the body. Those live in tickets.
- **Template**: 18 sections per ADR-0016 (`lib/refine-analysis.ts` `SPEC_ELEMENTS`). Upstream uses 7; the 18 is the DSF expansion. See § "The 18-section spec" below.
- **Downstream**: `/dsf-to-tickets` reads the durable `.scratch/<feature>/spec.md` (written by the auto-chained `dsf-refine`) and writes sibling tickets under `.scratch/<feature>/issues/<NN>-<slug>.md`, each carrying `**Source:** .scratch/<feature>/spec.md`. `dsf-triage` classifies the tickets; `dsf-refine` lifts per-ticket content from `spec.md` (ADR-0018 source-pointer-lift, source is the durable `spec.md`).

## Process

### 1. Explore the repo + resolve inputs

Explore the repo to understand the current state of the codebase, if you haven't already. Use the project's domain glossary vocabulary throughout the spec, and respect any ADRs in the area you're touching.

**Feature name.** The spec lands at `.scratch/<feature>/intent.md`. The feature name is:

- TUI mode: inferred from the session context, or asked when ambiguous.
- Non-interactive mode: required via `--feature <name>`. Missing → fail with `FEATURE_REQUIRED`.

**Conversation.** Where the spec content comes from:

- TUI mode: the current session's context window.
- Non-interactive mode: required via `--conversation <path>`. Missing → fail with `CONVERSATION_REQUIRED`.

### 2. Sketch seams

Before writing a word, sketch the seams the feature will be tested at and check them with the user. Existing seams should be preferred to new ones; take the highest seam possible. The fewer seams across the change, the better — the ideal number is one. One frontier round, one question, with a recommended answer.

In non-interactive mode, skip this step. (If the user wants seams checked, they ran `dsf-grill-with-docs` first; we trust the prior session.)

### 3. Write the spec

Write the spec file at `.scratch/<feature>/intent.md`. Create the feature directory if it doesn't exist. The file has frontmatter, a title narrative, and the 18 sections in template order.

- Frontmatter:
  - `spec_version: "1.0.0"`
  - `acceptance_criteria_version: "1.0.0"`
- Title narrative: `# <spec title>` — one paragraph, from the user's perspective.
- 18 sections under `## ` headings, in the order in § "The 18-section spec".

Do not include a `Status:` line, an AC checklist, or an `## Audit` block. Those live in the tickets that `/dsf-to-tickets` produces from this file.

When the run is non-interactive, prepend an AI-generated disclaimer to any side effect the skill itself records (matching the disclosure pattern in `skills/dsf-triage/SKILL.md:13`).

### 4. Auto-invoke dsf-refine (Phase 2)

After writing `intent.md`, auto-invoke `dsf-refine` via `skill_run('dsf-refine', { source_path: 'intent.md', feature, spec_path: 'spec.md' })`. Refine reads `intent.md`, runs the research phase (ADR-0017), and writes the durable `spec.md`. The auto-chain makes `/dsf-to-spec` a single command that always produces a refined, durable spec; there is no standalone interview mode.

Forward refine's `spec_path` and `spec_version` from the returned envelope into `dsf-to-spec`'s own envelope so downstream consumers can locate the durable spec without re-discovering it.

If refine returns T07 (`needs-info`), propagate that to `dsf-to-spec`'s envelope with a reason naming the missing context. The user sees a single command that ends in either a durable `spec.md` or a `needs-info` state; either is a complete run.

## Output contract

`dsf-to-spec` returns an envelope that forwards refine's `spec_path` and `spec_version` so downstream consumers can locate the durable spec without re-discovering it:

```json
{
  "spec_path": ".scratch/<feature>/spec.md",
  "spec_version": "1.0.0",
  "acceptance_criteria_version": "1.0.0",
  "source_path": ".scratch/<feature>/intent.md"
}
```

`source_path` is the user draft `dsf-to-spec` wrote; `spec_path` is the durable `spec.md` written by the auto-chained `dsf-refine`. Both fields are present on a successful run; if refine returns T07, the envelope carries refine's `needs-info` reason and the `spec_path` is unset.

## The 18-section spec

Each section must be present, even if its content is `TBD — to be filled by refine: <one-line question>`. No omissions.

1. **Problem Statement** — from the user's perspective.
2. **Proposed Solution** — high-level approach, from the user's perspective.
3. **Out of Scope** — explicit no-s; the deliberate refusals.
4. **User Stories** — extensive numbered list, `As an <actor>, I want a <feature>, so that <benefit>`.
5. **Functional Requirements** — system capabilities and behaviours (what the system does).
6. **Non-Functional Requirements** — performance, scalability, accessibility, i18n, etc.
7. **Testing Strategy** — how the feature is tested at each layer; which modules, fixtures, prior art.
8. **Testable Acceptance Criteria** — `Given <context>, when <action>, then <observable outcome>`.
9. **Edge Cases** — boundary conditions and unusual inputs.
10. **Error-Handling Requirements** — failure modes and recovery expectations.
11. **External Dependencies** — libraries, services, APIs the work depends on (from research, ADR-0017).
12. **Codebase Anchors** — files / modules / patterns the work touches (from research, ADR-0017).
13. **Data and Migration Considerations** — schema changes, data migration, rollback.
14. **Security and Privacy Considerations** — auth, secrets, PII, threat model.
15. **Observability Requirements** — logs, metrics, traces, alerts.
16. **Rollback Considerations** — how to revert; what depends on this.
17. **Applicable ADRs** — which ADRs apply; ADR-compliance notes from research (ADR-0017).
18. **Open Questions** — named questions with owners or resolution paths.

**Q1-B contract (content where grounded, TBD where silent):**

- **Content where the conversation grounds the section** — write normally.
- **`TBD — to be filled by refine: <one-line question>`** where the conversation is silent.

Honest about the gap; gives refine a concrete thing to interview on. Do not pad with empty prose; do not fabricate scope.

Avoid specific file paths or code snippets in this section; they go stale fast. Inline a snippet only if a prototype produced a state-machine / reducer / schema that encodes a decision more precisely than prose can; trim to the decision-rich parts.

## Hard rules

- **Output paths**: `.scratch/<feature>/intent.md` (user draft, written by `dsf-to-spec`) and `.scratch/<feature>/spec.md` (durable, written by the auto-chained `dsf-refine`). Create the feature directory if it doesn't exist.
- **Spec body shape**: frontmatter (`spec_version`, `acceptance_criteria_version`) + 18 sections. No `Status:` line. No `## Audit` block. No AC checklist in the body.
- **All 18 sections present**: every section heading appears in the body, even if its content is `TBD — to be filled by refine: <one-line question>`. No omissions.
- **`--non-interactive` strictness**: requires `--feature <name>` and `--conversation <path>`. Fail fast otherwise; no fallback.
- **No fabricated scope**: TBD where the conversation is silent; never invent scope.
- **Auto-chain is mandatory**: `/dsf-to-spec` always invokes `dsf-refine`. There is no opt-out for the auto-chain; the user-facing command always produces a durable `spec.md`.
- **Downstream consumers**: `/dsf-to-tickets` reads the durable `spec.md`; tickets carry `**Source:** spec.md`. Do not duplicate the spec content into tickets; tickets reference it.

## Reference docs

- `lib/refine-analysis.ts` — the 18-section template (`SPEC_ELEMENTS`, `SPEC_SECTION_HEADINGS`).
- `docs/adr/0016-18-section-spec-template.md` — 18-section template rationale.
- `docs/adr/0017-research-phase-sub-skill.md` — research phase surface.
- `docs/adr/0018-thin-ticket-source-pointer.md` — source-pointer-lift path (the durable `spec.md`, not the interview draft `intent.md`).
- `docs/adr/0020-spec-md-rename-auto-chain-fast-forward.md` — rename + auto-chain + T06 fast-forward. `dsf-to-spec` writes `intent.md`, auto-invokes `dsf-refine` to write `spec.md`.
- `skills/dsf-to-tickets/SKILL.md` — slicing skill; reads the durable `spec.md`.
- `skills/dsf-refine/SKILL.md` — refine; lifts per-ticket content from `spec.md` and writes the durable `spec.md` (overwrite on a T09 round).
- `GLOSSARY.md` — domain vocabulary; use terms verbatim.
- `docs/agents/issue-tracker.md` — tracker layout and ticket file conventions.

## Example

A minimal `intent.md` for "CSV export for the orders dashboard" (truncated for brevity). The auto-chained `dsf-refine` pass writes the durable `spec.md` from this draft — same shape with research annotations, per-AC markers, and a `## Changelog` entry appended.

```markdown
---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

# CSV export for the orders dashboard

Operations managers need to share order data with the warehouse team
and external auditors. The dashboard already supports filtering by
date range, status, and customer, but the only way to get the
filtered data out is to copy rows by hand — error-prone and slow for
results with more than ~50 rows. This spec proposes a CSV export
button that reflects the active filters.

## Problem Statement

Operations managers need to share order data with the warehouse team
and external auditors. The dashboard already supports filtering by
date range, status, and customer, but the only way to get the
filtered data out is to copy rows by hand — error-prone and slow for
results with more than ~50 rows.

## Proposed Solution

Add an "Export CSV" button next to the existing filter controls on the
orders dashboard. The button generates a CSV from the
currently-applied filters and triggers a browser download.

## Out of Scope

TBD — to be filled by refine: server-side CSV generation? >1000 row limit?

## User Stories

1. As an operations manager, I want to export the currently-filtered
   orders as CSV, so that I can share them with the warehouse team
   without manual copy-paste.
2. As an operations manager, I want the CSV to reflect the active
   filters (date range, status, customer), so that I don't have to
   re-filter downstream.
3. As an external auditor, I want the CSV to include the same columns
   visible in the dashboard, so that I can reconcile against the UI.

## Functional Requirements

- CSV generation is client-side using a small utility module.
- Reuse the existing filter state — no separate filter UI.
- The CSV serializer is pure (input: rows, output: CSV string).

## Non-Functional Requirements

TBD — to be filled by refine: any latency budget for export on the largest result sets?

## Testing Strategy

TBD — to be filled by refine: unit tests for the CSV serializer (column order, escaping, Unicode); one component test for the button click triggers a download.

## Testable Acceptance Criteria

- Given the dashboard with no filters applied, when the user clicks
  "Export CSV", then a file named `orders-<ISO-timestamp>.csv`
  downloads containing all columns visible in the table.
- Given the dashboard with a date range filter applied, when the user
  clicks "Export CSV", then the CSV contains only rows within that range.

## Edge Cases

TBD — to be filled by refine: behaviour when zero rows match the filter (empty file vs no download?).

## Error-Handling Requirements

TBD — to be filled by refine: behaviour on browser download block (silent fail vs user-visible error?).

## External Dependencies

TBD — to be filled by refine: a CSV utility library, or pure JS implementation?

## Codebase Anchors

TBD — to be filled by refine: which dashboard module owns the new button?

## Data and Migration Considerations

TBD — to be filled by refine: no data model changes expected; confirm.

## Security and Privacy Considerations

TBD — to be filled by refine: any PII concerns in exported data?

## Observability Requirements

TBD — to be filled by refine: log export events with user/timestamp?

## Rollback Considerations

TBD — to be filled by refine: feature is purely additive — confirm by listing the new files.

## Applicable ADRs

- ADR-0003: client-side data fetching via TanStack Query. The CSV reads
  from the query cache.

## Open Questions

- Should the CSV include the filter summary as a header row?
- Empty-filter-set behaviour: empty file vs no download?
```
