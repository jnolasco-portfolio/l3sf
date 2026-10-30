# 02: Make the applicable-ADRs render preamble-aware (fixes silent no-op and tsc error)

**What to build:** At T06, the applicable-ADRs narrowing render actually updates the ticket's `**Applicable ADRs:**` preamble field, and `tsc --noEmit` no longer errors. This mirrors the existing `computeResearchProvenanceUpdate` / `computeResolvedLibrariesUpdate` contract: render against the preamble, return `newPreamble`, let the dispatch verb write it back.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] `lib/ticket-file.ts` gains a preamble-aware upsert for the `**Applicable ADRs:**` line (mirroring `upsertPreambleResolvedLibrariesLine`).
- [x] `computeApplicableAdrsUpdate` renders against `ticket.preamble` and returns `newPreamble` instead of `newBody`.
- [x] `lib/engine/verbs/dispatch.ts` writes `preamble: result.newPreamble` for the applicable-ADRs block (no `"newPreamble" in result` guard).
- [x] A test seeds a ticket whose preamble carries `**Applicable ADRs:**` plus an `applicable-adrs narrow` audit note and asserts the preamble field is replaced with the narrowed set and no second line appears in the body.
- [x] `tsc --noEmit` reports no error at `lib/engine/verbs/dispatch.ts`.
- [x] `tests/ticket-file.test.ts` passes (its two `computeApplicableAdrsUpdate` tests updated to assert on `newPreamble`).

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
