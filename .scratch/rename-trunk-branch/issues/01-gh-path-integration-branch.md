# 01: GH-path integration branch — resolve it instead of hardcoding `master`

**What to build:** Stop hardcoding the GitHub-path integration branch. `lib/engine/verbs/dispatch.ts:663` passes `integrationBranch: "master"` to `proposeT06FromGhPath` (and, when wired, `proposeT11FromGhPath`). Resolve it the way the rest of the engine does — `readL3sfConfig(cwd)?.workspace?.baseBranch ?? "main"` — mirroring `lib/engine/seams/repository/local.ts:58,94` and `lib/engine/langgraph/subgraphs/merge.ts:77`. Update the one cassette assertion that encodes the old literal (`tests/engine/verbs/dispatch-gh-path.test.ts:893`) and pin the new behavior with tests. Fix the stale `canonical: master` doc comments in the two GitHub-path seams, `lib/engine/dispatch.ts:669`, and `lib/engine/envelope_impl/schemas.ts:69`.

**Why now:** The trunk branch of this repo was renamed `master` → `main` on 2026-10-14. The engine's own defaults already name `main` (local repository seam, merge subgraph); the GH path was the only place still asserting `master`. Any target repo whose trunk is `main` (the git default since 2020) is mis-targeted by the hardcode — the rename exposed it.

**Source:** rename of the repo trunk branch `master` → `main` (2026-10-14)
**Research:** context7=0, web_search=0, anchors=`lib/engine/verbs/dispatch.ts:663`, `lib/engine/dispatch.ts:665-681`, `lib/engine/l3sf-config.ts:18` (`readL3sfConfig`), `lib/engine/seams/repository/local.ts:58,94`, `lib/engine/langgraph/subgraphs/merge.ts:77`, `lib/engine/seams/refine-github-path.ts:76`, `lib/engine/seams/implement-github-path.ts:67`
**Resolved Libraries:** none
**Applicable ADRs:** none
**Blocked by:** None

Status: done

- [x] `lib/engine/verbs/dispatch.ts` no longer contains the literal `"master"`; it passes `readL3sfConfig(args.cwd)?.workspace?.baseBranch ?? "main"` to `proposeT06FromGhPath`.
- [x] `tests/engine/verbs/dispatch-gh-path.test.ts` — the refusal assertion (line ~893) matches the resolved branch (`git rev-parse main failed`), and the existing fallthrough test asserts the recorded cassette commands cite `main`.
- [x] A new test proves `l3sf.config.json` `workspace.baseBranch` overrides the default (cassette sees the configured branch name).
- [x] The T06 pipeline still issues exactly 8 shell calls in the fallthrough test (no extra git call added to resolve the branch).
- [x] Stale `canonical: master` doc comments updated: `lib/engine/seams/refine-github-path.ts`, `lib/engine/seams/implement-github-path.ts`, `lib/engine/dispatch.ts:669`, `lib/engine/envelope_impl/schemas.ts:69`.
- [x] `node --test tests/engine/verbs/dispatch-gh-path.test.ts` is green locally (19/19).
- [x] `npm test` is green locally (1400 tests, 1392 pass, 8 skip, 0 fail).
- [x] No behavior change on the local (Markdown tracker) dispatch path.

## Audit

### Implement (2026-10-14)

`lib/engine/verbs/dispatch.ts` gained `resolveIntegrationBranch(cwd)` — `readL3sfConfig(cwd)?.workspace?.baseBranch ?? "main"` — and the GH-path fallthrough now passes its result instead of the `"master"` literal. Resolution reads config only, so no shell call was added to the pipeline (the fallthrough test still counts 8).

`tests/engine/verbs/dispatch-gh-path.test.ts`:
- The AC-2 fallthrough test asserts the recorded commands cite `main` and that no command cites `master`.
- The AC-4 refusal test now matches `git rev-parse main failed`.
- New test: `workspace.baseBranch: "trunk"` in `l3sf.config.json` overrides the default; the cassette sees `git rev-parse trunk` and never `git rev-parse main`.

Doc comments in `lib/engine/seams/refine-github-path.ts`, `lib/engine/seams/implement-github-path.ts`, `lib/engine/dispatch.ts`, and `lib/engine/envelope_impl/schemas.ts` no longer call `master` canonical.

Verified:
- `node --test tests/engine/verbs/dispatch-gh-path.test.ts` — 19 tests, 19 pass.
- `npm test` — 1400 tests, 1392 pass, 8 skip, 0 fail (unchanged from baseline).
- `npm run typecheck` — the same 3 pre-existing errors as before this ticket (`agent-frontmatter-audit.test.ts:252`, `dispatch.test.ts:462`, `dispatch.test.ts:475`); no new errors.

Gap found in passing (not fixed — out of scope): `tests/engine/verbs/dispatch-gh-path.test.ts` is not listed in the `npm test` script, so this regression pin does not run under `npm test` (same for `tests/engine/verbs/merge-dispatch.test.ts`). It is green when run directly.
