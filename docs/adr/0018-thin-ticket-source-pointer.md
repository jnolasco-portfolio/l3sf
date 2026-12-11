---
status: accepted
---

# Thin-ticket + source-pointer model for l3sf-to-tickets

`l3sf-to-tickets` tickets carry `**Source:** <parent-spec-path>` instead of an inline `## Spec` block. Refine gains a second lift path (`source-pointer-lift`) that follows `**Source:**` to the parent spec and lifts content from there, alongside the existing `body-lift` path. Triage may read the parent spec via `**Source:**` to inform classification. The T07 refusal rule from ADR-0013 is refined: a ticket without `## Spec` and without `## L3SF Supplement` no longer auto-fails if it carries `**Source:**`.

## Context

L3SF targets free / local LLMs with 128k context. Slicing a parent plan into N tickets produces duplication when each ticket inlines the parent's 18 sections verbatim:

- N tickets × ~6 KB per ticket of duplicated content eats ~32% of the 128k context window for a single feature's worth of tickets.
- Smaller models lose coherence earlier in long files; the duplicated content buries actionable surface in the middle of each ticket.

Two failures compound:

1. **Token waste** on duplicated content.
2. **Drift risk**: parent changes → N tickets stale.

The current `l3sf-to-tickets` template (per ADR-0013) inlines a `## Spec` block with 7 stub sections. With the 18-section template (ADR-0016), that block would grow to 18 stubs, increasing per-ticket size further. The to-spec / to-tickets parity assumption loses to the local-LLM context budget for to-tickets-origin tickets.

## Decision

`l3sf-to-tickets` tickets carry `**Source:** <parent-spec-path>` instead of an inline `## Spec` block.

### Y-shape ticket body

```markdown
# <NN>: <Ticket title>

**What to build:** <end-to-end behaviour, not layer-by-layer>
**Source:** <path-to-parent-spec>
**Research:** context7=N queries, web_search=N queries, anchors=N
**Resolved Libraries:** name@version (context7_id), name@version (context7_id)
**Applicable ADRs:** ADR-XXXX, ADR-XXXX, ADR-XXXX
**Blocked by:** <blocker numbers/titles or "None (can start immediately)">

Status: needs-triage

- [ ] Acceptance criterion 1 (lifted from parent spec ## Testable Acceptance Criteria)
- [ ] Acceptance criterion 2
- [ ] Acceptance criterion 3

## Audit
```

The `## Spec` block is intentionally absent. Refine follows `**Source:**` to lift the 18 sections from the parent spec at lift time (source-pointer-lift, ADR-0018).

Triage contract expanded: triage may read the parent spec via the `**Source:**` field to inform classification (Triage's RoleTooling already includes read_file; no new tool wiring required).

Local ticket template updated to Y-shape; AC checklist content lifted from parent spec's `## Testable Acceptance Criteria`.

**Body checklist is a render, not a source (ADR-0014).** The `- [ ]` checklist at the top of the ticket body is a render of `spec.md ## Testable Acceptance Criteria`. The Engine regenerates the checklist on T06 (replace) and T09 (append) via `regenerateAcceptanceChecklist` in `lib/ticket-file.ts`. The `l3sf-to-tickets` template's checklist is the pre-refine draft; once refine writes spec.md and T06 fires, the body checklist is replaced with the spec's active ACs (markers stripped) and dropped items move to a `### Dropped` subsection.
- **Changelog is written by refine, not to-tickets (ADR-0015).** `l3sf-to-tickets` does not write `## Changelog` entries; `l3sf-refine` appends them when it writes spec.md.

### Issue template

```markdown
## Parent

A reference to the parent issue on the tracker (if the source was an existing issue, otherwise omit this section).

## What to build

The end-to-end behaviour this ticket makes work, from the user's perspective, not layer-by-layer implementation.

## Acceptance criteria

- [ ] Criterion 1
- [ ] Criterion 2

## Blocked by

- A reference to each blocking ticket, or "None (can start immediately)".

```

### Hard rules

- **Ticket shape**: `Status: needs-triage`. Never any of the upstream triage role labels — triage is the gate.
- **Y-shape body**: title + what-to-build + `**Source:**` + `**Research:**` + `**Resolved Libraries:**` + `**Applicable ADRs:**` + blocked-by + AC checklist + `## Audit`. No `## Spec` block inline (ADR-0018).
- **`**Source:**`** is required** unless the source is the conversation itself; in that case use `**Source:** conversation` and let `l3sf-to-spec` cover the rest. To-tickets should always have a real source path.
- **One ticket per file**: never combine tickets into a single file.
- **Blockers declared**: every ticket's blocking edges are explicit, never implicit.
- **AC checklist content**: lifted from the parent spec's `## Testable Acceptance Criteria`. Do not author new criteria; the parent's AC list is the source.
- **Triage-and-refine consumer**: the ticket's `**Source:**` is input for triage to inform classification (triage may read the parent). Refine uses source-pointer-lift to read the parent and produce spec.md.

### Research augmentation

After refine runs, the ticket body is re-rendered with two additional fields that surface research findings without duplicating the full spec.md content:

- **`**Research:**`** — mirrors the changelog provenance format: `context7=N queries, web_search=N queries, anchors=N`. Same string, same fields. Enables the implementer to verify what research ran at a glance without reading spec.md.
- **`**Resolved Libraries:**`** — `name@version (context7_id)` per library, comma-separated. The `context7_id` is the canonical context7 path (e.g. `/tanstack/query`). Libraries with null `context7_id` are omitted (they live in spec.md `## External Dependencies` but weren't resolved). Cap at 5 libraries (mirrors the research output cap from ADR-0017).

Both fields are opt-in: they only appear when refine actually ran research (the ticket has a non-empty `ResearchArtifact`). The `**Source:**` field remains required for all to-tickets-origin tickets regardless of research status.

### Per-ticket ADR narrowing

Each ticket carries a `**Applicable ADRs:**` field listing the ADRs the slice must honour. The list is the feature-wide parent spec's `## Applicable ADRs` filtered to the slice's scope via a conservative rule: include every parent ADR by default; exclude an ADR only when the slice demonstrably does not touch the constraint's domain. The narrowing rationale lives in an audit trail `note` event with `action: "applicable_adrs"` carrying `{ adr_id: narrowing_rationale }` per ADR. The Engine renders `**Applicable ADRs:**` from the audit trail at T06 / T09 — same pattern as the AC checklist render (ADR-0014). The field is not authored in the ticket body during this pass.

The conservative narrowing rule produces overlapping ADR lists across tickets — universal ADRs (template format, git policy, distribution model) appear in every ticket; scoped ADRs appear in slices that touch their domain. This is intentional: missing an applicable ADR is worse than including a redundant one. The implementer's `- [ ]` checklist for "read all listed ADRs" is shorter than "decide which ADRs to read." The Engine's render guarantees the ticket body's list stays in sync with spec.md after T09 revisions. The per-ADR narrowing rationale lives in the same audit trail event (not in the ticket body), keeping the body compact for local LLM contexts while preserving the rationale for review / debugging.

### Supersedes

- **ADR-0013** — T07 refusal rule. A `**Source:**` field is now an acceptable source surface alongside `## Spec` and `## L3SF Supplement`.