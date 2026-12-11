# Bug: `l3sf_to_tickets` bridge writes tickets without `- [ ]` AC checklist in ticket body

**Found during:** qa-e2e-2026-10-25 (Phase C1/C2), 2026-10-25
**Component:** `lib/spec-workflow/to-tickets.ts` (off-engine bridge)
**Severity:** medium
**Environment:** off-engine bridge (`bin/l3sf-mcp.ts`), `feature=todo-app`

## Symptom

Tickets written by `l3sf_to_tickets` lack the `- [ ]` acceptance criterion checklist in the ticket body. When the Engine later dispatches refine or implement, it expects the checklist to be present to generate the spec and verify implementation.

Example ticket body from the sweep:
```markdown
# 07: CLI `list` prints all todos with status indicators

**What to build:** CLI `list` prints all todos with status indicators

**Source:** .scratch/todo-app/spec.md
**Applicable ADRs:** ADR-0001, ADR-0018, ADR-0020
**Blocked by:** None (can start immediately)

Status: needs-triage

Lifted from parent spec .scratch/todo-app/spec.md `## Functional Requirements` (item 2):

> CLI `list` prints all todos with status indicators

## Audit
```

The ticket body should contain:
```markdown
- [ ] AC-1: CLI `list` with no todos prints nothing and exits 0.
- [ ] AC-2: CLI `list` after two adds prints both, open before done.
...
```

## Root cause

The bridge's `l3sf_to_tickets` tool writes ticket files from the spec.md but does not lift the `## Testable Acceptance Criteria` section into the ticket body as a checklist. The ticket body only contains the lifted FR/US narrative and the `**Source:**` pointer.

When the Engine later processes the ticket, it expects a `- [ ]` checklist to validate that the ticket has testable criteria. The dispatch refuses with:
```
TICKET_NO_ACCEPTANCE_CRITERIA: ticket carries no acceptance criterion
```

## Impact

- Bridge-written tickets cannot proceed past triage into refine/implement without manual AC injection
- The off-engine bridge appears to work (writes files) but produces tickets that are one step from usable
- Manual workaround: edit ticket body to add `- [ ]` checklist lifted from spec.md

## Fix

Update `lib/spec-workflow/to-tickets.ts` to lift `## Testable Acceptance Criteria` from spec.md into the ticket body as a `- [ ]` checklist, matching what the upstream `/to-tickets` fork produces for planned tickets.

## Acceptance criteria

1. `l3sf_to_tickets` writes ticket files with a `- [ ]` checklist in the body
2. The checklist items correspond to the ACs in the source spec.md
3. Bridge-written tickets pass `l3sf dispatch` triage without `TICKET_NO_ACCEPTANCE_CRITERIA`
4. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures
