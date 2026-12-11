# 01: Preserve non-checklist ticket body lines through the T06/T09 acceptance-criteria render

**What to build:** `computeAcceptanceChecklistUpdate` currently rebuilds the ticket body as `frontMatter + active checklist lines` and only re-appends `split.afterChecklist`, which is always empty because `splitBodyChecklist` sets `activeEnd = lines.length` when there is no `### Dropped` heading. Every non-checklist line below the first checklist item is therefore deleted on the first T06 render — including the `Lifted from parent spec …` provenance block that `l3sf_to_tickets` writes deliberately. Make the render preserve all body content outside the checklist region, so a bridge-authored ticket survives its first T06 byte-identical apart from the checklist. See `.scratch/qa-e2e-2026-10-16-full-rerun/bug-reports/01-t06-render-drops-lift-provenance.md`.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] `splitBodyChecklist` (or its replacement) returns the body text between the end of the checklist region and the end of the body, so `afterChecklist` is non-empty when the body carries prose below the checklist.
- [x] `computeAcceptanceChecklistUpdate` re-appends all non-checklist lines that sit between the checklist and the `## Audit` heading, in their original order.
- [x] Given a bridge-authored ticket (`runToTickets`) whose body holds the `Lifted from parent spec …` block below the checklist, one `computeAcceptanceChecklistUpdate({ mode: "replace" })` call leaves that block byte-identical.
- [x] Given a body with a `### Dropped` subsection, the dropped block is replaced (not duplicated) and any prose after it is preserved.
- [x] A regression test in `tests/` covers both cases and fails against the current `splitBodyChecklist`.
- [x] `npx tsx --test tests/ticket-file.test.ts` (and any test file that exercises the checklist render) passes with 0 failures.

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
