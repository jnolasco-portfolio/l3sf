# 12: enforce the review-commit staleness guard in replay mode — the check is an environment fact, not an agent-window fact

**What to build:** rerun ticket 07's staleness guard (review dispatch refused when the ticket's last T11 `[commit: <sha>; …]` binding does not equal the dispatch repo's current HEAD) is currently skipped alongside ticket 06's newness guard whenever `REPLAY_SCRIPT` / `L3SF_REPLAY_ENVELOPE` is set. That skip is wrong for this guard alone: the staleness check needs only the parsed audit trail and `git rev-parse HEAD` — both available before the agent runs, regardless of whether the agent is real or a replay cassette. Guard 06 must stay replay-skipped (a replayed run cannot produce the mid-dispatch commit the newness rule demands), but guard 07 should refuse a stale binding in replay mode exactly as in live mode. Cleanup: `tests/qa-e2e/full-transition-matrix.test.ts` drives T11→T18 through the CLI seam with the canned `IMPLEMENT_COMMIT = "abc1234"` — with the guard live that fixture would (correctly) refuse. Replace the canned constant with the target repo's real init SHA (captured inside the test body after `git init`), propagated to the pre-seeded T11 audit bindings, `implementEnvelope`, `ciEnvelope` artifact ids, and the review/verify envelope commit SHAs, so binding == HEAD holds through the T11→T18 walk (the matrix commits nothing after init, so one real SHA is sound). Worktree routing stays a valid skip cause for guard 07 (guard 11's note event then carries only the worktree cause for review runs).

**Blocked by:** 11 (the note-event mechanism restructures the same capture block).

**Status:** done

- [x] A review dispatch under `REPLAY_SCRIPT` with a stale T11 binding is refused with the typed refusal naming both SHAs (same message as live mode); no agent call.
- [x] A review dispatch under `REPLAY_SCRIPT` with a binding equal to HEAD applies T18 and writes no guard note event (the guard ran, nothing skipped).
- [x] A review dispatch with worktree routing is still not staleness-checked, and the skip note names only the worktree cause.
- [x] The transition-matrix fixture uses a real commit SHA for the audit bindings and envelope pins; every T01–T29 row still applies through the CLI seam with the staleness guard live.
- [x] `npx tsx --test tests/engine/verbs/dispatch-review-stale.test.ts tests/qa-e2e/full-transition-matrix.test.ts` passes with 0 failures.

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
