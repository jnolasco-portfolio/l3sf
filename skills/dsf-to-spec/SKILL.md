---
name: dsf-to-spec
display_name: To Spec
description: "Turn the current conversation into a spec and publish it to the DSF tracker: no interview, just synthesis of what you already discussed. DSF adaptation: the spec uses an 18-section template (ADR-0016) and is published inline under `## Spec` in a ticket at `Status: needs-triage`; triage classifies, `dsf-refine` lifts the inline content to `.scratch/<feature>/spec.md`."
disable-model-invocation: true
---

This skill takes the current conversation context and codebase understanding and produces a spec. Do NOT interview the user; just synthesize what you already know.

The issue tracker and triage label vocabulary should have been provided to you. If not, tell the user to run `/dsf-setup-matt-pocock-skills`.

**Provenance:** a vendored, modified fork of matt-pocock's `to-spec` skill (upstream https://github.com/mattpocock/skills), customized for the Dark Software Factory (DSF) per the four DSF Adaptations below. Not kept in sync with upstream; treat local edits as the source of truth.

## DSF Adaptation

The upstream `to-spec` publishes a bare spec issue with the `ready-for-agent` label and skips triage. DSF diverges on four points; together they are the contract for this skill.

- **Carrier**: the spec is published inline under `## Spec` in a DSF-shaped ticket at `Status: needs-triage` (per `lib/state-machine.ts` `TICKET_STATES` and `lib/ticket-file.ts`). The ticket is the carrier; the spec is the deliverable. No sidecar spec file is written by this skill — `dsf-refine` writes `.scratch/<feature>/spec.md` later, on a `ready-to-spec` ticket.
- **Template**: 18 sections per ADR-0016 (`lib/refine-analysis.ts` `SPEC_ELEMENTS`). Upstream uses 7. See § "The 18-section spec" below.
- **Triage gate**: the ticket goes to `needs-triage`, not `ready-for-agent`. `dsf-triage` classifies.
- **Refine lift**: `dsf-refine` (on a `ready-to-spec` ticket) lifts the inline spec into `.scratch/<feature>/spec.md`. Do not write `spec.md` from this skill. Slicing is `dsf-to-tickets`' job, not this skill's — if the work clearly needs more than one vertical slice, surface the rest in `### Open Questions` (section 18) and hand off to `/dsf-to-tickets` after this skill runs.

## Process

### 1. Explore the repo + resolve inputs

Explore the repo to understand the current state of the codebase, if you haven't already. Use the project's domain glossary vocabulary throughout the spec, and respect any ADRs in the area you're touching.

**Feature name.** The ticket lands at `.scratch/<feature>/issues/<NN>-<slug>.md`. The feature name is:

- TUI mode: inferred from the session context, or asked when ambiguous.
- Non-interactive mode: required via `--feature <name>`. Missing → fail with `FEATURE_REQUIRED`.

**Conversation.** Where the spec content comes from:

- TUI mode: the current session's context window.
- Non-interactive mode: required via `--conversation <path>`. Missing → fail with `CONVERSATION_REQUIRED`.

### 2. Sketch seams

Before writing a word, sketch the seams the feature will be tested at and check them with the user. Existing seams should be preferred to new ones; take the highest seam possible. The fewer seams across the change, the better — the ideal number is one. One frontier round, one question, with a recommended answer.

In non-interactive mode, skip this step. (If the user wants seams checked, they ran `dsf-grill-with-docs` first; we trust the prior session.)

### 3. Write the spec and publish

Write the 18-section spec body inline in the ticket under `## Spec` (see § "The 18-section spec" below for the section list). Then publish the ticket to the configured tracker (per `docs/agents/issue-tracker.md`). Local markdown (default):

- Path: `.scratch/<feature>/issues/<NN>-<slug>.md` where `<NN>` is the next number after the highest existing ticket under that feature, and `<slug>` is a short kebab-case slug of the title.
- Frontmatter:
  - `Status: needs-triage` — triage will classify.
  - `## Audit` heading present (intake appends the first audit event; this skill does not pre-populate).
  - Title as the H1 (`# <NN>: <Ticket title>`).
- Body: a short `**What to build:**` summary, the 18-section `## Spec` block, and the AC checklist.
- Acceptance criteria checkboxes (`- [ ] …`) — copy each criterion from `### Testable Acceptance Criteria` (section 8) into the ticket body's criteria list so the standard `## Audit` machinery tracks them. The body checklist is a pre-refine render (ADR-0014); `dsf-refine` regenerates it on T06 / T09.

When the run is non-interactive, prepend an AI-generated disclaimer to any side effect the skill itself records (matching the disclosure pattern in `skills/dsf-triage/SKILL.md:13`). The local-tracker's `## Comments` section is human-readable history per `docs/agents/issue-tracker.md:11` and does not need the disclaimer for body content; reserve the disclaimer for audit events written by the skill.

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

- **Ticket shape**: `Status: needs-triage`. Never `ready-for-agent`, `ready-for-human`, or any other status — triage is the gate.
- **Inline spec**: 18 sections under `## Spec` block in the ticket body. No sidecar file.
- **All 18 sections present**: every section heading appears in the body, even if its content is `TBD — to be filled by refine: <one-line question>`. No omissions.
- **`--non-interactive` strictness**: requires `--feature <name>` and `--conversation <path>`. Fail fast otherwise; no fallback.
- **No fabricated scope**: TBD where the conversation is silent; never invent scope.
- **One ticket per call**: slicing is `dsf-to-tickets`' job.
- **Triage-and-refine consumer**: the inline 18-section `## Spec` is input for triage classification AND for `dsf-refine`'s body-lift (ADR-0018). The ticket is the upstream; the spec is the durable form. To-tickets-origin tickets use source-pointer-lift instead — see `skills/dsf-to-tickets/SKILL.md`.
- **Body checklist is a render, not a source (ADR-0014).** The `dsf-to-spec` checklist is the pre-refine draft; once refine writes spec.md and T06 fires, the body checklist is replaced with the spec's active ACs (markers stripped) and the dropped items move to a `### Dropped` subsection.
- **Changelog is written by refine, not to-spec (ADR-0015).** `dsf-to-spec` does not write `## Changelog` entries; `dsf-refine` appends them when it writes spec.md.

## Reference docs

- `lib/state-machine.ts` — `TICKET_STATES`, the canonical state vocabulary.
- `lib/ticket-file.ts` — the ticket file parser; what `## Audit` requires.
- `lib/refine-analysis.ts` — the 18-section template refine lifts to (ADR-0016).
- `docs/agents/issue-tracker.md` — tracker layout and ticket file conventions.
- `docs/agents/triage-labels.md` — role vocabulary (read-only reference for this skill).
- `GLOSSARY.md` — domain vocabulary; use terms verbatim.
- `docs/adr/0016-18-section-spec-template.md` — 18-section template rationale.
- `docs/adr/0017-research-phase-sub-skill.md` — research phase surface.
- `docs/adr/0018-thin-ticket-source-pointer.md` — source-pointer model (applies to to-tickets, not to-spec).

## Example

A minimal ticket body for "CSV export for the orders dashboard" (truncated for brevity):

```markdown
# 04: Add CSV export to the orders dashboard

**What to build:** A button on the orders dashboard that exports the
currently-filtered orders as a CSV file the user can download.

**Blocked by:** None (can start immediately)

Status: needs-triage

- [ ] Given the dashboard with no filters applied, when the user clicks
      "Export CSV", then a file named `orders-<ISO-timestamp>.csv`
      downloads containing all columns visible in the table.
- [ ] Given the dashboard with a date range filter applied, when the user
      clicks "Export CSV", then the CSV contains only rows within that range.

## Spec

### Problem Statement

Operations managers need to share order data with the warehouse team
and external auditors. The dashboard already supports filtering by
date range, status, and customer, but the only way to get the
filtered data out is to copy rows by hand — error-prone and slow for
results with more than ~50 rows.

### Proposed Solution

Add an "Export CSV" button next to the existing filter controls on the
orders dashboard. The button generates a CSV from the
currently-applied filters and triggers a browser download.

### Out of Scope

TBD — to be filled by refine: server-side CSV generation? >1000 row limit?

### User Stories

1. As an operations manager, I want to export the currently-filtered
   orders as CSV, so that I can share them with the warehouse team
   without manual copy-paste.
2. As an operations manager, I want the CSV to reflect the active
   filters (date range, status, customer), so that I don't have to
   re-filter downstream.
3. As an external auditor, I want the CSV to include the same columns
   visible in the dashboard, so that I can reconcile against the UI.

### Functional Requirements

- CSV generation is client-side using a small utility module.
- Reuse the existing filter state — no separate filter UI.
- The CSV serializer is pure (input: rows, output: CSV string).

### Testing Strategy

TBD — to be filled by refine: unit tests for the CSV serializer (column order, escaping, Unicode); one component test for the button click triggers a download.

### Testable Acceptance Criteria

- Given the dashboard with no filters applied, when the user clicks
  "Export CSV", then a file named `orders-<ISO-timestamp>.csv`
  downloads containing all columns visible in the table.
- Given the dashboard with a date range filter applied, when the user
  clicks "Export CSV", then the CSV contains only rows within that range.

### Edge Cases

TBD — to be filled by refine: behaviour when zero rows match the filter (empty file vs no download?).

### Error-Handling Requirements

TBD — to be filled by refine: behaviour on browser download block (silent fail vs user-visible error?).

### External Dependencies

TBD — to be filled by refine: a CSV utility library, or pure JS implementation?

### Codebase Anchors

TBD — to be filled by refine: which dashboard module owns the new button?

### Data and Migration Considerations

TBD — to be filled by refine: no data model changes expected; confirm.

### Security and Privacy Considerations

TBD — to be filled by refine: any PII concerns in exported data?

### Observability Requirements

TBD — to be filled by refine: log export events with user/timestamp?

### Rollback Considerations

TBD — to be filled by refine: feature is purely additive — confirm by listing the new files.

### Applicable ADRs

- ADR-0003: client-side data fetching via TanStack Query. The CSV reads
  from the query cache.

### Open Questions

- Should the CSV include the filter summary as a header row?
- Empty-filter-set behaviour: empty file vs no download?

## Audit
```
