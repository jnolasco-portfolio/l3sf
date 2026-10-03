---
status: accepted
---

# Thin-ticket + source-pointer model for dsf-to-tickets

`dsf-to-tickets` tickets become thin: title + what-to-build + blocked-by + AC checklist + `**Source:** <parent-spec-path>` + `## Audit`. Refine gains a second lift path (`source-pointer-lift`) that follows `**Source:**` to the parent spec and lifts content from there, alongside the existing `body-lift` path. Triage may read the parent spec via `**Source:**` to inform classification. The T07 refusal rule from ADR-0013 is refined: a ticket without `## Spec` and without `## DSF Supplement` no longer auto-fails if it carries `**Source:**`.

## Context

DSF targets free / local LLMs with 128k context. Slicing a parent plan into N tickets produces duplication when each ticket inlines the parent's 18 sections verbatim:

- N tickets × ~6 KB per ticket of duplicated content eats ~32% of the 128k context window for a single feature's worth of tickets.
- Smaller models lose coherence earlier in long files; the duplicated content buries actionable surface in the middle of each ticket.

Two failures compound:

1. **Token waste** on duplicated content.
2. **Drift risk**: parent changes → N tickets stale.

The current `dsf-to-tickets` template (per ADR-0013) inlines a `## Spec` block with 7 stub sections. With the 18-section template (ADR-0016), that block would grow to 18 stubs, increasing per-ticket size further. The to-spec / to-tickets parity assumption loses to the local-LLM context budget for to-tickets-origin tickets.

## Decision

`dsf-to-tickets` tickets carry `**Source:** <parent-spec-path>` instead of an inline `## Spec` block.

### Y-shape ticket body

```markdown
# <NN>: <Ticket title>

**What to build:** <end-to-end behaviour, not layer-by-layer>
**Source:** <path-to-parent-spec>
**Blocked by:** <blocker numbers/titles or "None (can start immediately)">

Status: needs-triage

- [ ] <AC 1 from parent spec ## Testable Acceptance Criteria>
- [ ] <AC 2 ...>
- [ ] <AC 3 ...>

## Audit
```

The `## Spec` block is omitted. Refine follows `**Source:**` to lift content from the parent spec.

### Refine's two lift paths

| Path | Trigger | Source of 18 sections |
|---|---|---|
| `body-lift` | Ticket has `## Spec` block with 18 sections | ticket body |
| `source-pointer-lift` | Ticket has `**Source:**` field | parent spec (read once at lift time) |

The lift procedure becomes:

1. If `**Source:**` is present: read the parent spec file, lift 18 sections into draft spec.md (one lift, no per-section fold).
2. Else if `## Spec` block is present with 18 sections: lift from ticket body.
3. Else: T07 (`needs-info`).

### T07 refusal rule (refined)

A ticket without `## Spec` and without `## DSF Supplement` no longer auto-fails. It fails only when it also lacks `**Source:**`. The refined refusal rule:

> A ticket reaches T07 (`needs-info`) only when it has neither `## Spec`, nor `## DSF Supplement`, nor `**Source:**`. Hand-written tickets must include one of these surfaces before refine can proceed.

### Triage contract

Triage reads the ticket body to classify. New capability: if the ticket carries `**Source:**`, triage may read the parent spec to inform classification. Triage's `RoleTooling` already includes `read_file`; no new tool wiring required. Triage emits a `note` audit event when it reads the parent.

## Consequences

- **`dsf-to-tickets` SKILL.md template** changes from inline-7-stub to thin-body.
- **`dsf-refine`'s procedure** gains a lift-path branching step.
- **`dsf-triage`'s procedure** optionally reads the parent via `**Source:**`.
- **T07 refusal rule refined** to accept `**Source:**` as a valid source surface.
- **Ticket body size shrinks** for to-tickets-origin tickets (~500 B vs ~3-10 KB).
- **Single source of truth** for sliced work: the parent spec, not N duplicated ticket bodies.
- **Per-section provenance markers** in spec.md gain `_(lifted-from-source)_`.

## Considered alternatives

- **Keep inline 18 sections per ticket.** Rejected: duplicates content; 32% of 128k context window for one feature. Token cost dominates benefit.
- **Keep 7-stub inline.** Rejected: doesn't match to-spec parity at 18 sections (ADR-0016).
- **Have to-tickets reference parent at heading level** (e.g., per-section `See parent ## X`). Rejected: partial duplication; smaller models still pattern-match against duplicated prose.
- **Make to-spec also use source-pointer.** Rejected: to-spec originates from conversation; there is no parent spec to point at.
- **Thin body but no source pointer** (just AC + title + status). Rejected: refine has no source to lift from; every thin ticket hits T07.

## Future

- **Multi-source tickets** (multiple parent specs per ticket). Out of scope.
- **Per-source provenance markers** for partial lifts (e.g., section A from parent X, section B from parent Y). Out of scope.
- **Triage's parent-read as a required step** rather than optional. Out of scope for MVP; deferred to Phase 2 review.

## Refines

- **ADR-0013** — T07 refusal rule. A `**Source:**` field is now an acceptable source surface alongside `## Spec` and `## DSF Supplement`.