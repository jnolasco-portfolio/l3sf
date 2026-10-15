# 01: GH-path integration branch — resolve it instead of hardcoding `master`

**What to build:** Stop hardcoding the GitHub-path integration branch. `lib/engine/verbs/dispatch.ts:663` passes `integrationBranch: "master"` to `proposeT06FromGhPath` (and, when wired, `proposeT11FromGhPath`). Resolve it the way the rest of the engine does — `readDsfConfig(cwd)?.workspace?.baseBranch ?? "main"` — mirroring `lib/engine/seams/repository/local.ts:58,94` and `lib/engine/langgraph/subgraphs/merge.ts:77`. Update the one cassette assertion that encodes the old literal (`tests/engine/verbs/dispatch-gh-path.test.ts:893`) and pin the new behavior with tests. Fix the stale `canonical: master` doc comments in the two GitHub-path seams, `lib/engine/dispatch.ts:669`, and `lib/engine/envelope_impl/schemas.ts:69`.

**Why now:** The trunk branch of this repo was renamed `master` → `main` on 2026-10-14. The engine's own defaults already name `main` (local repository seam, merge subgraph); the GH path was the only place still asserting `master`. Any target repo whose trunk is `main` (the git default since 2020) is mis-targeted by the hardcode — the rename exposed it.

**Source:** rename of the repo trunk branch `master` → `main` (2026-10-14)
**Research:** context7=0, web_search=0, anchors=`lib/engine/verbs/dispatch.ts:663`, `lib/engine/dispatch.ts:665-681`, `lib/engine/dsf-config.ts:18` (`readDsfConfig`), `lib/engine/seams/repository/local.ts:58,94`, `lib/engine/langgraph/subgraphs/merge.ts:77`, `lib/engine/seams/refine-github-path.ts:76`, `lib/engine/seams/implement-github-path.ts:67`
**Resolved Libraries:** none
**Applicable ADRs:** none
**Blocked by:** None

Status: needs-triage

- [ ] `lib/engine/verbs/dispatch.ts` no longer contains the literal `"master"`; it passes `readDsfConfig(args.cwd)?.workspace?.baseBranch ?? "main"` to `proposeT06FromGhPath`.
- [ ] `tests/engine/verbs/dispatch-gh-path.test.ts` — the refusal assertion (line ~893) matches the resolved branch (`git rev-parse main failed`), and the existing fallthrough test asserts the recorded cassette commands cite `main`.
- [ ] A new test proves `dsf.config.json` `workspace.baseBranch` overrides the default (cassette sees the configured branch name).
- [ ] The T06 pipeline still issues exactly 8 shell calls in the fallthrough test (no extra git call added to resolve the branch).
- [ ] Stale `canonical: master` doc comments updated: `lib/engine/seams/refine-github-path.ts`, `lib/engine/seams/implement-github-path.ts`, `lib/engine/dispatch.ts:669`, `lib/engine/envelope_impl/schemas.ts:69`.
- [ ] `node --test tests/engine/verbs/dispatch-gh-path.test.ts` is green locally.
- [ ] `npm test` is green locally.
- [ ] No behavior change on the local (Markdown tracker) dispatch path.

## Audit
