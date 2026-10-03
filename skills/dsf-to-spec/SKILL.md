---
name: dsf-to-spec
display_name: To Spec
description: "Turn a TUI conversation or a transcript file into a DSF-shaped ticket at `Status: needs-triage`, with a 7-section spec body inline under `## Spec` and a `## DSF Supplement` block. Triage classifies; downstream `dsf-refine` upgrades the spec to the durable 15-section form. Use when a conversation has produced decided work that's too big for one context window and needs to survive being split across several sessions."
disable-model-invocation: true
---

# To Spec

**Provenance:** a vendored, modified fork of matt-pocock's `to-spec` skill (upstream https://github.com/mattpocock/skills), customized for the Dark Software Factory (DSF): ticket shape is `Status: needs-triage` + `## Audit` (per `lib/state-machine.ts` `TICKET_STATES` and `lib/ticket-file.ts`); the spec body lives inline under `## Spec` in the ticket file (no sidecar); a `## DSF Supplement` block follows with the DSF-specific fields triage needs to classify. Not kept in sync with upstream; treat local edits as the source of truth.

Upstream `to-spec` synthesises a spec from the current conversation without an interview. This fork preserves that contract — no interview — and adapts the output to the DSF ticket shape.

## Reference docs

- `lib/state-machine.ts` — `TICKET_STATES`, the canonical state vocabulary.
- `lib/ticket-file.ts` — the ticket file parser; what `## Audit` requires.
- `lib/refine-analysis.ts` — the 15-section template `dsf-refine` upgrades to.
- `docs/agents/issue-tracker.md` — tracker layout and ticket file conventions.
- `docs/agents/triage-labels.md` — role vocabulary (read-only reference for this skill).
- `GLOSSARY.md` — domain vocabulary; use terms verbatim.
- `docs/adr/` — applicable ADRs.

## Process

### 1. Resolve inputs

**Feature name.** The ticket lands at `.scratch/<feature>/issues/<NN>-<slug>.md`. The feature name is:

- TUI mode: inferred from the session context, or asked when ambiguous.
- Non-interactive mode: required via `--feature <name>`. Missing → fail with `FEATURE_REQUIRED`.

**Conversation.** Where the spec content comes from:

- TUI mode: the current session's context window.
- Non-interactive mode: required via `--conversation <path>`. Missing → fail with `CONVERSATION_REQUIRED`.

### 2. Sketch seams (TUI mode only)

Before writing a word, sketch the seams the feature will be tested at and check them with the user. One frontier round, one question, with a recommended answer. Prefer existing seams to new ones; take the highest seam possible. The fewer seams across the change, the better.

In non-interactive mode, skip this step. (If the user wants seams checked, they ran `dsf-grill-with-docs` first; we trust the prior session.)

### 3. Synthesize the 7-section spec

Write the upstream 7-section spec body, using the project's `GLOSSARY.md` vocabulary throughout:

1. **Problem Statement** — from the user's perspective.
2. **Solution** — from the user's perspective.
3. **User Stories** — extensive numbered list, `As an <actor>, I want a <feature>, so that <benefit>`.
4. **Implementation Decisions** — modules, interfaces, technical clarifications, schema changes, API contracts.
5. **Testing Decisions** — what makes a good test (external behaviour, not implementation), which modules are tested, prior art.
6. **Out of Scope** — explicit no-s; the deliberate refusals.
7. **Further Notes** — anything else that survived the synthesis.

Avoid specific file paths or code snippets in this section; they go stale fast. Inline a snippet only if a prototype produced a state-machine / reducer / schema that encodes a decision more precisely than prose can; trim to the decision-rich parts.

### 4. Synthesize the `## DSF Supplement`

Append a `## DSF Supplement` block to the ticket body with:

- **Always-3** (always emitted, regardless of conversation content):
  - `### Acceptance Criteria` — `Given <context>, when <action>, then <observable outcome>`. If the conversation can't ground a criterion, leave it out (don't fabricate scope).
  - `### Open Questions` — named questions with owners or resolution paths, not placeholders.
  - `### Dependencies` — modules, hooks, files the work depends on.
- **Surfaced extras** (emit only when the conversation explicitly mentions the topic):
  - `### Edge Cases`
  - `### Error Handling Requirements`
  - `### Security and Privacy Considerations`
  - `### Observability Requirements`
  - `### Rollback Considerations`
  - `### Applicable ADRs`
  - `### Data and Migration Considerations`

**Inclusion rule (A-explicit):** a section is included only when the conversation explicitly mentions the topic. If the conversation says nothing about security, no `### Security and Privacy Considerations` section is written. Don't pad with empty `TBD` blocks.

**TBD handling:** when an included section is incomplete, mark the unfinished item with `TBD — to be filled by refine: <one-line question>`. Honest about the gap; gives refine a concrete thing to interview on.

### 5. Write the ticket

Publish to the configured tracker (per `docs/agents/issue-tracker.md`). Local markdown (default):

- Path: `.scratch/<feature>/issues/<NN>-<slug>.md` where `<NN>` is the next number after the highest existing ticket under that feature, and `<slug>` is a short kebab-case slug of the title.
- Frontmatter:
  - `Status: needs-triage` — triage will classify.
  - `## Audit` heading present (intake appends the first audit event; this skill does not pre-populate).
  - Title as the H1 (`# <NN>: <Ticket title>`).
- Body: a short `**What to build:**` summary, the `## Spec` block (step 3), and the `## DSF Supplement` block (step 4).
- Acceptance criteria checkboxes (`- [ ] …`) — copy each criterion from the supplement's `### Acceptance Criteria` into the ticket body's criteria list so the standard `## Audit` machinery tracks them.

When the run is non-interactive, prepend an AI-generated disclaimer to any side effect the skill itself records (matching the disclosure pattern in `skills/dsf-triage/SKILL.md:13`). The local-tracker's `## Comments` section is human-readable history per `docs/agents/issue-tracker.md:11` and does not need the disclaimer for body content; reserve the disclaimer for audit events written by the skill.

### 6. Multi-ticket conversations

One ticket per call. If the conversation contains multiple distinct tickets worth of work, write the primary one and surface the rest in the supplement's `### Open Questions`. Slicing is `dsf-to-tickets`' job, not this skill's. (Matches the upstream contract: "a single issue".)

## Hard rules

- **Ticket shape**: `Status: needs-triage`. Never `ready-for-agent`, `ready-for-human`, or any other status — triage is the gate.
- **Inline spec**: `## Spec` block in the ticket body. No sidecar file.
- **Always-3 supplement**: Acceptance Criteria + Open Questions + Dependencies are always present. Other sections only when the conversation explicitly surfaces them.
- **`--non-interactive` strictness**: requires `--feature <name>` and `--conversation <path>`. Fail fast otherwise; no fallback.
- **No fabricated scope**: TBD when an included section is incomplete; omit when not mentioned.
- **One ticket per call**: slicing is `dsf-to-tickets`' job.
- **Triage-and-refine consumer**: the inline `## Spec` and the `## DSF Supplement` are input for triage classification AND for `dsf-refine`'s source content lift. Refine lifts the 7 inline sections + 3 always-3 supplement + 7 surfaced extras into the 15-section durable spec at `.scratch/<feature>/spec.md` via the structural mapping in `skills/dsf-refine/SKILL.md` step 2. The ticket is the upstream; the spec is the durable form.
- **Body checklist is a render, not a source (ADR-0014).** The `- [ ]` checklist at the top of the ticket body is a render of `spec.md ## Testable Acceptance Criteria`. The Engine regenerates the checklist on T06 (replace) and T09 (append) via `regenerateAcceptanceChecklist` in `lib/ticket-file.ts`. The `dsf-to-spec` checklist is the pre-refine draft; once refine writes spec.md and T06 fires, the body checklist is replaced with the spec's active ACs (markers stripped) and the dropped items move to a `### Dropped` subsection. `to-spec` does not write the body checklist with knowledge of the spec.md markers — it writes the pre-refine draft and lets the Engine render the post-refine form.
- **Changelog is written by refine, not to-spec (ADR-0015).** `dsf-to-spec` does not write `## Changelog` entries; `dsf-refine` appends them when it writes spec.md. The first T06 writes an entry with `spec_version: "1.0.0"`; subsequent T06/T09 revisions append new entries with bumped versions.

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

### Solution

Add an "Export CSV" button next to the existing filter controls on
the orders dashboard. The button generates a CSV from the
currently-applied filters and triggers a browser download.

### User Stories

1. As an operations manager, I want to export the currently-filtered
   orders as CSV, so that I can share them with the warehouse team
   without manual copy-paste.
2. As an operations manager, I want the CSV to reflect the active
   filters (date range, status, customer), so that I don't have to
   re-filter downstream.
3. As an external auditor, I want the CSV to include the same columns
   visible in the dashboard, so that I can reconcile against the UI.

### Implementation Decisions

- CSV generation is client-side using a small utility module.
- Reuse the existing filter state — no separate filter UI.
- The CSV serializer is pure (input: rows, output: CSV string).

### Testing Decisions

- Unit tests for the CSV serializer (column order, escaping, Unicode).
- One component test for the button click triggers a download.

### Out of Scope

- Exporting more than 1,000 rows.
- Server-side CSV generation.
- Excel (.xlsx) format.

### Further Notes

The warehouse team currently pulls data from a SQL view directly; this
is a UX win, not a data-model change.

## DSF Supplement

### Acceptance Criteria

- Given the dashboard with no filters applied, when the user clicks
  "Export CSV", then a file named `orders-<ISO-timestamp>.csv`
  downloads containing all columns visible in the table.
- Given the dashboard with a date range filter applied, when the user
  clicks "Export CSV", then the CSV contains only rows within that range.
- TBD — to be filled by refine: behaviour when zero rows match the
  filter (empty file vs no download?).

### Dependencies

- The existing `useOrdersQuery` hook.
- The dashboard's filter state.

### Open Questions

- Should the CSV include the filter summary as a header row?
- Empty-filter-set behaviour: empty file vs no download?

### Rollback Considerations

The feature is purely additive — a new button, a new utility module.
Reverting the merge commit restores prior behaviour.

### Applicable ADRs

- ADR-0003: client-side data fetching via TanStack Query. The CSV reads
  from the query cache.

## Audit
```
