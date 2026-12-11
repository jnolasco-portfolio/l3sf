# 09: Merge accepts a human-approved T23 verification — resolve merge verification evidence from T23 when no T20 exists

**What to build:** `verificationPassFromAudit` in `lib/merge-analysis.ts` (line ~448) resolves the merge input `verification_artifact_id` **only** from a `T20` transition event. A verification that honestly returns `result: blocked` (e.g. scoped `not_run` criteria for multi-ticket specs) routes `T23 (ready-for-verify → awaiting-human-decision)`; the human approving merge records `T26 (ship)` — and then `l3sf dispatch` on the merge permanently refuses with `verification_artifact_id … (T20: '(none)') but was 'verification-unknown'` because `lib/engine/verbs/dispatch.ts` (line ~536) feeds `verificationPassFromAudit(...) ?? "verification-unknown"`. Legal route `verify→T23→ship/T26→merge` has no terminal. When no T20 event exists, fall back to the last T23 transition event's first evidence ref, but only when a T26 (human merge approval) event exists later in the audit log (the human accepted the blocked verification). See `.scratch/qa-e2e-2026-10-16-full-rerun/bug-reports/09-t23-ship-route-cannot-merge.md`.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] A ticket whose last verification is a T23 event followed by a T26 event resolves `verification_artifact_id` from the T23 event's evidence ref instead of `verification-unknown`.
- [x] A T23 event with no subsequent T26 event still resolves `verification-unknown` (merging requires the human approval).
- [x] Tickets whose verification passed (T20) resolve exactly as today — the T20 branch is unchanged.
- [x] The merge dispatch on a T23+T26 ticket completes `T28 (ready-to-merge → done)` in a regression test keyed on the audit-event list, not on the LLM.
- [x] `npx tsx --test tests/engine/verbs/merge-dispatch.test.ts tests/merge-analysis.test.ts tests/merge-transitions.test.ts` passes with 0 failures.

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
