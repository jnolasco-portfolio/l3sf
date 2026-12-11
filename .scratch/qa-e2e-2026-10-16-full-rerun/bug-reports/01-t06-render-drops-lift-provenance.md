# Bug: T06 AC render deletes the ticket's lifted-provenance block

**Found during:** qa-e2e-l3sf rerun (Phase C2, live T06 on a bridge-authored ticket), 2026-10-16
**Component:** `lib/ticket-file.ts` (`splitBodyChecklist` → `computeAcceptanceChecklistUpdate`)
**Severity:** low–medium (ticket traceability lost; no state corruption)
**Environment:** `/tmp/qa-todo-app`, `l3sf resume 01 --feature=todo-app` (T06 fast-forward), model `Ornith-1.5-35B-A3B-GGUF-Q4_K_M`

## Symptom

`l3sf_to_tickets` (ADR-0028 bridge) writes each ticket with a provenance block
below the checklist:

```
- [ ] AC1: ...

Lifted from parent spec .scratch/todo-app/spec.md `## User Stories` (item 1):

> As a developer, I can add a todo with a title so I remember it later.

## Audit
```

The first T06 render on that ticket (either the spec-probe fast-forward or the
sub-agent path) deletes the `Lifted from parent spec …` line and its blockquote.
The ticket body becomes front matter + Status + checklist only. Nothing in the
audit records the deletion.

## Root cause

`splitBodyChecklist` (`lib/ticket-file.ts:1253-1308`) computes:

```ts
let activeEnd = lines.length;          // no `### Dropped` heading present
...
const activeLines = lines.slice(firstChecklistIdx, activeEnd)
  .filter((l) => CHECKLIST_ITEM_PATTERN.test(l ?? ""));
const afterChecklist = lines.slice(activeEnd).join("\n");   // always ""
```

When there is no `### Dropped` block, `activeEnd` is the last line of the body,
so `afterChecklist` is always the empty string. `computeAcceptanceChecklistUpdate`
then rebuilds the body as `[frontMatter, ...activeLines]` and only re-appends
`split.afterChecklist` when it is non-empty. Every non-checklist line below the
first checklist item is therefore dropped, including prose the bridge wrote on
purpose.

## Impact

- The ticket loses the source-item pointer that makes the lift auditable
  (ADR-0018 source-pointer-lift; `lib/spec-workflow/to-tickets.ts:198` emits it
  deliberately and comments explain why it is derived rather than hardcoded).
- The bridge's own contract in `docs/adr/0028-off-engine-spec-workflow-bridge.md`
  says bridge tickets "enter the canonical pipeline unchanged". The first T06
  mutates them destructively rather than only re-rendering the checklist.
- Any human-authored note placed under the checklist is equally at risk.

## Reproduction (deterministic, no LLM)

`.scratch/qa-e2e-2026-10-16-full-rerun/probes/probe-render-defect.mts`:

1. Write `intent.md`, run `runRefine` (bridge) → `spec.md`.
2. `runToTickets` → ticket file (contains the lifted-provenance block).
3. `readTicket` → `computeAcceptanceChecklistUpdate({ mode: "replace", … })`.
4. Result `newBody` contains no `Lifted from parent spec` line.

Live confirmation: `/tmp/qa-todo-app/.scratch/todo-app/issues/01-…md` before
T06 had the block; after T06 it does not, and the two orchestrator `note`
events (AC render + research render) do not mention removal.

## Acceptance criteria

- The first T06 render on a bridge-authored ticket preserves every non-checklist
  line between the checklist and the `## Audit` heading (the lift-provenance
  block stays byte-identical).
- Lines above the first checklist item are never dropped.
- A `### Dropped` subsection still replaces only the dropped block.
- `computeAcceptanceChecklistUpdate` reports `changed: false` when only
  whitespace outside the checklist would differ.

## Resolution

