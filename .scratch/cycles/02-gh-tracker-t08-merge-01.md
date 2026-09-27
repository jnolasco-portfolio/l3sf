# 02-gh-tracker-t08-merge cycle log

## Cycle 1 — T08 trigger detector + envelope builder + soft-fail side effects

- **slice**: DSF detects PR-A approval + MERGEABLE + mergedAt and proposes
  the T08 human_gate envelope (decision: approve_refinement, versions, merge
  SHA, operation_id), posts the T08 Issue comment, and auto-deletes the spec
  branch (soft-fail on each side effect).
- **seam**: `lib/engine/seams/dispatch-t08.ts` — `proposeT08TransitionFromPrMerged(options) -> { kind: "applied" | "not_applicable" | "refused", ... }`
  - composes `readPrReviewState` (ticket 01) for the trigger enum
  - re-reads `gh pr view --json mergeCommit,mergedAt` to recover the actual merge SHA
  - builds the typed `human_gate` envelope the dispatch entry feeds into `decide`
  - posts `gh issue comment --body '<audit-anchor>'` (soft-fail)
  - runs `git push origin --delete spec/<NN>-<slug>` (soft-fail)
- **test**: `tests/engine/seams/dispatch-t08.test.ts` (13 tests, all green)
- **RED proof**: prior cycle `npx tsx --test tests/engine/seams/dispatch-t08.test.ts` failed with `ERR_MODULE_NOT_FOUND: file:///home/jnolasco/code/jnolasco/dark-factory/lib/engine/seams/dispatch-t08.ts`
- **GREEN proof**:
  ```
  npx tsx --test tests/engine/seams/dispatch-t08.test.ts
  ℹ tests 13
  ℹ pass 13
  ℹ fail 0
  ```
- **anti-pattern audit**:
  - [x] test name reads as a user behavior (e.g. "APPROVED + MERGEABLE + mergedAt fires T08")
  - [x] asserts on observable return / side effect at the seam (result.kind, recorded commands, body substring)
  - [x] expected values are independent literals / fixtures (MERGE_COMMIT_SHA constant, not a recomputation of the impl)
  - [x] no mocking of internal collaborators; only the external seam (`shellOut` cassette, mirroring `intake-fetch.ts` / `repository-gh.ts`)
  - [x] no horizontal slicing — only this slice's tests exist for this seam
- **version-bias audit**:
  - [x] no `META-INF/spring.factories` (N/A — Node/TS project)
  - [x] no `javax.*` (N/A)
  - [x] no networknt 1.x `JsonSchema` (N/A — uses zod 4.6.5)
  - [x] no Spring AI 1.x keys (N/A)
  - [x] no unverified autoconfig exclusions (N/A)
  - [x] every framework API has a `version_proof` snippet (N/A — only Zod 4 schemas; no framework calls)
- **status**: GREEN
