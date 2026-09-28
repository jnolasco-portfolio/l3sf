# 02: GitHub tracker — T08 from PR-A merge

**What to build:** the T08 transition (`spec-awaiting-human` → `ready-to-implement`) fires when PR-A is `APPROVED` + merged. End-to-end behavior: a GitHub-tracked ticket at `spec-awaiting-human` with PR-A merged transitions on the next dispatch tick; an Issue comment records the audit event with the merge commit SHA; the spec branch is auto-deleted (soft-fail).

**Blocked by:** 01-gh-tracker-poll-skeleton

**Status:** done

- [x] When `pr_review_state === "approved"` AND `mergeable === "MERGEABLE"` AND `mergedAt !== null`, DSF fires T08 (`spec-awaiting-human` → `ready-to-implement`).
- [x] The T08 Issue comment records: T-number, decision (`approve_refinement`), `spec_version`, `acceptance_criteria_version`, the merge commit SHA, and `operation_id`. Comment is posted via `gh issue comment <n> --body <event>`.
- [x] After T08 fires, DSF runs `git push origin --delete spec/<NN>-<slug>`. Failure is logged but does not affect the state-machine transition.
- [x] The integration branch tip now contains the spec commit. T11 (when it lands) can branch from this tip.
- [x] `specMetadataMatches` accepts the merge commit's frontmatter versions (already implemented in `lib/refine-spec.ts`; no changes needed there).
- [x] Tests at the seam boundary: cassette covers merge-state-true → T08, branch-deletion failure as soft, Issue-comment post failure as soft.

## Comments

- 2026-09-27T22:30:00Z — branch `02-gh-tracker-t08-merge` created from `master`; commit d9d30d0.
- 2026-09-27T22:30:00Z — SHA re-recorded: the branch advanced past `d9d30d0` with `ce1dc39` (record-SHA fixup) and `083d8c2` (check the T11-branchable criterion), so the recorded commit was stale. Branch tip is `083d8c2`.
- 2026-09-27T23:10:00Z — closed by `close` skill: commit 083d8c2 on branch `02-gh-tracker-t08-merge` merged into `master`.

## Audit
