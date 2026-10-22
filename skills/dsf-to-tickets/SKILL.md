---
name: dsf-to-tickets
display_name: To Tickets
description: Break a plan, spec, or conversation into tracer-bullet tickets, each declaring its blocking edges. Published to the local-markdown tracker.
disable-model-invocation: true
---

# To Tickets

Break a plan or spec into **tracer-bullet** tickets: narrow, vertical slices of behavior.

**Provenance:** a vendored, modified fork of matt-pocock's `to-tickets` skill. Local edits are the source of truth.

## Process

### 1. Gather context
Work from the conversation or a passed reference. When slicing a spec, fetch `.scratch/<feature>/spec.md` and read its 18 sections.

### 2. Explore
Ground ticket titles and descriptions in `GLOSSARY.md`. Look for prefactoring opportunities: "Make the change easy, then make the easy change."

### 3. Draft tracer-bullets
- **Vertical**: Each slice cuts through every layer (schema, API, UI, tests).
- **Demoable**: A completed slice is verifiable on its own.
- **Sized**: Each slice fits in one context window.
- **Sequence**: Declare explicit blocking edges.

**Wide refactors** (expand–contract):
For high blast-radius changes, sequence it as **expand–contract**: add the new form (expand), migrate callers in batches, then delete the old form (contract).

### 4. Quiz the user
Present the breakdown: Title, Blockers, and Delivery. **Wait for explicit approval of every ticket and edge before publishing.**

### 5. Publish
Write one file per ticket to `.scratch/<feature-slug>/issues/<NN>-<slug>.md`. Use the template below.

<local-ticket-template>

# <NN>: <Ticket title>

**What to build:** End-to-end behavior from the user's perspective.
**Source:** <path-to-durable-spec-md>
**Research:** context7=N queries, web_search=N queries, anchors=N
**Resolved Libraries:** name@version (context7_id)
**Applicable ADRs:** ADR-XXXX
**Blocked by:** Ticket numbers or "None".

Status: needs-triage

- [ ] AC checklist (lifted from Source ## Testable Acceptance Criteria)

## Audit

</local-ticket-template>

## Hard rules

- **Ticket Shape**: `Status: needs-triage`.
- **Source Field**: Required pointer to the durable `spec.md`. Refine uses this for `source-pointer-lift`.
- **AC Checklist**: Render only from the parent spec. Do not author new criteria here. **A slice with no criterion in the parent spec is not a slice** — the spec needs a criterion for that requirement first. The 2026-10-20 sweep's ticket 05 (FR-3, static assets) shipped with an empty checklist and the verify role invented a criterion id to verify against; the engine now refuses an implement dispatch for a ticket with no criterion.
- **No Inline Spec**: Tickets rely on the Source pointer.
- **One File Per Ticket**: Never combine tickets.
- **Explicit Blockers**: Every dependency must be declared.

## Reference docs

- `lib/ticket-file.ts` — The ticket parser and renderer.
- `docs/adr/0014`, `0015`, `0018` — Ticket shape and source-pointer rationale.
- `skills/dsf-triage/SKILL.md` — The triage skill.
