# 11: write a note event into the ticket audit whenever a dispatch guard is skipped (replay cassette / worktree routing)

**What to build:** `lib/engine/verbs/dispatch.ts` has two integrity guards on the implement/review dispatches (rerun tickets 06, 07): the T11 commit-newness guard and the T11-binding staleness guard. Both are **skipped silently** when the run is a replay cassette (`REPLAY_SCRIPT` / `L3SF_REPLAY_ENVELOPE` set — no real agent turn, so no commit window) or when `l3sf.config.json` routes the worker to a per-ticket worktree (the dispatch cwd's HEAD is not the worker's commit tree). The ticket audit then has no record that an integrity check was not evaluated — the trail silently omits guard coverage. When a guard is skipped for role `implement` or `review`, emit **one aggregated note event** into the ticket's `## Audit` through the existing `pendingNoteEvents` write path (appended after the decision event, timestamps respected): `event_type: "note"`, `transition_id: ""`, `operation_id: "guard-skip"`, reason naming the guard id, the skip cause(s), and that the integrity check did not evaluate. Example: `t11-commit-newness-guard skipped: replay cassette active (no real agent commit window; commit newness not evaluated)`. No state change; exactly one note per dispatch; no note for any other role; no note when the guard actually ran (including a guard refusal).

**Blocked by:** None (can start immediately).

**Status:** done

- [x] An implement dispatch under `REPLAY_SCRIPT` (in-process override) applies a canned T11 SHA and writes exactly one note event containing `t11-commit-newness-guard skipped: replay cassette active`.
- [x] A review dispatch under `REPLAY_SCRIPT` (in-process override) applies T18 and writes exactly one note event containing `t11-binding-staleness-guard skipped: replay cassette active`.
- [x] An implement dispatch with `l3sf.config.json` `workspace.kind: "worktree"` applies a canned T11 SHA and writes exactly one note event containing `worktree routing`.
- [x] A live local-mode implement dispatch with a fabricated commit SHA is still refused and writes **no** skip note (negative control).
- [x] Note events ride the existing `pendingNoteEvents` ordering (after the decision event) and cause no state change (`Status:` unchanged).
- [x] `npx tsx --test tests/engine/verbs/dispatch-t11-newness.test.ts tests/engine/verbs/dispatch-review-stale.test.ts` passes with 0 failures; full `npm test` regression run checked for raw audit-list assertions broken by the new notes (CLI-replay matrix steps now carry notes).

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
