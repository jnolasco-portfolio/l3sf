# 02: Make the research-preamble re-render idempotent

**What to build:** `upsertPreambleResearchLine` removes the existing `**Research:**` line, then re-inserts it after the `**Source:**` anchor. The anchor regex `/^(?:\*\*Source:\*\*|Source:)\s*.+?\s*$/m` lets `\s*` consume the newline after the Source value plus the blank line the removal produced, so the re-inserted line lands below a stray blank line and `computeResearchProvenanceUpdate` reports `changed: true` even when the value is unchanged — emitting a redundant `regenerate-research-…` audit note and breaking the bridge's documented "first re-render is a no-op" invariant. Make the upsert byte-idempotent when the value already matches. See `.scratch/qa-e2e-2026-10-16-full-rerun/bug-reports/02-research-preamble-rerender-not-noop.md`.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] The `**Source:**` anchor stops at end-of-line and never consumes the following newline (`\s*$` in the anchor does not match across `\n`).
- [x] When the existing `**Research:**` value equals the spec-derived provenance, `upsertPreambleResearchLine` returns the preamble unchanged and `computeResearchProvenanceUpdate` returns `changed: false`.
- [x] Replacing a `**Research:**` line leaves no blank line where the old line was.
- [x] No `regenerate-research-…` audit event is appended when the preamble is unchanged.
- [x] A regression test in `tests/` covers the idempotent case and the changed-value case, and fails against the current `upsertPreambleResearchLine`.
- [x] `npx tsx --test tests/ticket-file.test.ts` passes with 0 failures.

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
