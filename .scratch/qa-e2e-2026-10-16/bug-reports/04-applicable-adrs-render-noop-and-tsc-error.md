# Bug: applicable-ADRs re-render is a silent no-op (and breaks `tsc --noEmit`)

**Found during:** qa-e2e-l3sf (Phase E/F), 2026-10-16
**Component:** `lib/engine/verbs/dispatch.ts` (line ~1013), `lib/ticket-file.ts` (`computeApplicableAdrsUpdate`, line 722)
**Severity:** high
**Environment:** `npm run typecheck` (`tsc --noEmit`) and every T06 dispatch

## Symptom

`tsc --noEmit` fails on `main`:

```
lib/engine/verbs/dispatch.ts(1013,13): error TS2322: Type 'unknown' is not assignable to type 'string'.
```

The line is:

```ts
preamble: "newPreamble" in result ? result.newPreamble : augmentedTicket.preamble,
```

where `result = computeApplicableAdrsUpdate(...)`.

## Root cause

Commit `669b04d` wired the Applicable ADRs render and introduced `computeApplicableAdrsUpdate`, which returns `{ ok: true; newBody: string; ... }` and operates on `args.ticket.body`.

Commit `c1cd672` ("fix(ticket-file): write Research/Resolved Libraries to the preamble") converted BOTH dispatch render blocks from `body: result.newBody` to `preamble: "newPreamble" in result ? result.newPreamble : augmentedTicket.preamble`. It correctly converted `computeResearchProvenanceUpdate` and `computeResolvedLibrariesUpdate` (which now return `newPreamble`), but it ALSO rewrote the applicable-ADRs block, which still calls `computeApplicableAdrsUpdate` (returns `newBody`).

Two consequences:

1. **Type error.** `"newPreamble" in result` narrows to a property that does not exist on the declared union, so `result.newPreamble` is `unknown`; assigning it to `preamble: string` fails `tsc --noEmit`.
2. **Silent no-op.** At runtime `"newPreamble" in result` is always `false` for the applicable-ADRs result, so `augmentedTicket.preamble` is written back unchanged and `result.newBody` is dropped. The `note` audit event claiming "applicable-adrs re-rendered from audit trail" is appended, but the ticket's `**Applicable ADRs:**` line is never updated.

Compounding: `**Applicable ADRs:**` lives in the ticket *preamble* (the metadata block before `Status:`, alongside `**Source:**`, `**Research:**`, `**Resolved Libraries:**`, `**Blocked by:**`) — see any `/tmp/qa-todo-app/.scratch/todo-app/issues/*.md`. `computeApplicableAdrsUpdate` passes `args.ticket.body` (the region *after* `Status:`) to `upsertApplicableAdrsLine`, so even if the result were applied it would insert a second `**Applicable ADRs:**` line into the body rather than replace the preamble field.

## Impact

- `npm run typecheck` is red on `main`.
- T06's applicable-ADRs narrowing (ADR-0018) never lands on the ticket; the audit trail asserts a re-render that did not happen (audit/reality divergence).
- Fixing only the type error by applying `newBody` to the body would introduce a duplicate field line.

## Fix

Mirror the sibling `c1cd672` fix exactly:

1. Add `upsertPreambleApplicableAdrsLine(preamble, adrs)` in `lib/ticket-file.ts`, mirroring `upsertPreambleResolvedLibrariesLine`.
2. Change `computeApplicableAdrsUpdate` to render against `args.ticket.preamble` and return `newPreamble`.
3. In `lib/engine/verbs/dispatch.ts`, write `preamble: result.newPreamble` (the guard is no longer needed).
4. Update the two `computeApplicableAdrsUpdate` unit tests to assert on `newPreamble`.

## Acceptance criteria

- `tsc --noEmit` reports no error at dispatch.ts.
- A ticket whose preamble carries `**Applicable ADRs:**` and whose audit log carries an `applicable-adrs narrow` note has its preamble field replaced by the narrowed set at T06 (and no second line appears in the body).
- No duplicate `**Applicable ADRs:**` line is produced.

## Links
- `lib/engine/verbs/dispatch.ts:1013`, `lib/ticket-file.ts:722`
- Commits: `669b04d`, `c1cd672`
