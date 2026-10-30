# 06: reject a T11 proposal whose commit_sha does not name a commit newer than the spawn-time HEAD

**What to build:** a T11 proposal (`ready-to-implement → ready-for-ci`) is accepted whenever the implement envelope's `commit_sha` passes SHA-shape validation — even when no commit was produced (the agent never called `create_commit`) and the pinned SHA is the parent/ancestor of the spawn-time HEAD. Observed 2026-10-17: ticket 12's first implement dispatch ended its tool loop with `commit_calls=0`, pinned the pre-existing spec commit `3cd4525…` as `commit_sha`, and the engine recorded T11 — corrupting the audit's `[commit: <sha>; …]` binding that the review later trusted (downstream: rerun bugs 07/08). Add an accept-side check in the dispatch verb (the point that already holds the ticket audit events and can shell out through the repo seam): for a T11 proposal, resolve the envelope's `commit_sha` and refuse with a typed refusal unless (a) the SHA exists in the repo, and (b) the spawn-time HEAD (capture `git rev-parse HEAD` at dispatch start) is an ancestor of it (`git merge-base --is-ancestor <spawnHead> <sha>` succeeds and the SHAs differ). Refuse with a message naming both the supplied SHA and the spawn-time HEAD so the operator can re-run implement. See `.scratch/qa-e2e-2026-10-16-full-rerun/bug-reports/06-implement-t11-accepted-without-create-commit.md`.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] A T11 envelope pinning the spawn-time HEAD itself (or any ancestor) is refused with a typed refusal naming both SHAs; no T11 transition is recorded.
- [x] A T11 envelope whose SHA does not exist in the repo is refused the same way.
- [x] A T11 envelope with a genuine new commit (spawn HEAD is an ancestor) is accepted unchanged.
- [x] Scope-change proposals (T12, `commit_sha` null) are unaffected.
- [x] The spawn-time HEAD is captured once per dispatch before the implement sub-graph runs, and the check runs before the transition is recorded.
- [x] Regression tests in `tests/engine/verbs/dispatch.test.ts` (or the owning file) cover all three commit-SHA cases with a fixture repo seam; `npx tsx --test tests/engine/verbs/dispatch.test.ts tests/implement-transitions.test.ts` passes with 0 failures.

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
