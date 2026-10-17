# 07: Review dispatch pins "commit under review" to the T11 envelope hash instead of the tree

**Severity:** High (correctness of the review gate)
**Phase surfaced:** C5, `/tmp/qa-todo-app` ticket 12, sweep `qa-e2e-2026-10-16-full-rerun`
**Date:** 2026-10-17

## Symptom

After bug 06 (T11 accepted with no actual commit), the working tree held the
implementation untracked and the branch had two fresh orchestrator-recovery
commits (`3791eaa` implementation, `1c7d9b3` audit trail). The review dispatch
was then told the commit under review was `3cd4525b5d1d…` — the spawn-time HEAD
captured in the earlier T11 event — and it validated exactly that:

> "Review evaluated both axes against commit 3cd4525… the diff vs. its parent is
> only a ticket Status line flip plus appended audit entries."

The review never looked at `3791eaa`, the actual current implementation commit.
The verdict (`changes_requested`, "FR-7 unimplemented") is correct **for the
wrong reason chain** — it evaluated a commit that T11's own record did not
represent.

## Expected

The review gate resolves the commit under review from the repo state at
dispatch time (current HEAD, or the T11 event's evidence artifact), and fails
loudly when the T11 record's hash no longer exists on the branch tip it names.
A stale-envelope hash must abort the dispatch (`DISPATCH_REJECTED`), not steer
the review at a dead commit.

## Actual

The envelope supplied `3cd4525…`; the review agent trusted it and built its
entire verdict on a docs-only diff.

## Impact

Reviews can approve on `HEAD`-advancing-but-wrong commits and — the observed
direction — reject implementations that are in fact on the tip, forcing
pointless changes_requested rounds.

## Related

* bug 06 (root: T11 accepted without `create_commit`, so the envelope's hash is
  spawn-time HEAD by construction).
* bug 08: the next implement dispatch absorbed this stale frame and reset the
  branch backward to `3cd4525` to "make the review's world true".
