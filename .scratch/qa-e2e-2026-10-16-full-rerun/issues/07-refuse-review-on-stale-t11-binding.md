# 07: refuse the review dispatch when the ticket's last T11 commit binding is not the current HEAD

**What to build:** the Review Sub-agent's contract (`lib/engine/langgraph/prompts/l3sf-review.md`, step 1 / hard rule "Never invent the commit under review") pins `review_analysis.reviewed_commit_sha` to the **last T11 event's `[commit: <sha>; …]` binding** in the ticket audit. When that binding is stale relative to the git state — observed in the 2026-10-17 sweep: the review evaluated a docs-only commit (`3cd4525`) while the implementation already sat on the branch tip (`3791eaa`/`1c7d9b3`) — the review builds its whole verdict on a dead diff and the ticket round-trips through a pointless changes_requested cycle. Add a guard where the dispatch verb resolves the review spawn (the point that already knows the ticket's audit events): refuse with a typed refusal when the last T11 transition event's `[commit: <sha>` binding does not equal `git rev-parse HEAD`, so the operator re-runs implement instead of steering the review at a stale commit. The refusal must quote both SHAs. See `.scratch/qa-e2e-2026-10-16-full-rerun/bug-reports/07-review-pins-stale-commit-from-t11-envelope.md`.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] Dispatching the review role on a ticket whose last T11 event's commit SHA differs from `git rev-parse HEAD` returns a typed refusal naming both SHAs, and appends a rejection event to the ticket.
- [x] When the binding equals HEAD, the review dispatch proceeds unchanged.
- [x] The guard reads the binding from the parsed audit events, not from regex over the raw file wherever possible; reuse the existing `[commit: <sha>]` parser if one exists (see `lib/verify-analysis.ts` `verify…` comment block for the format).
- [x] A regression test in `tests/engine/verbs/dispatch.test.ts` (or the owning file) covers both branches with a fixture audit list and a fake git-seam HEAD.

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
