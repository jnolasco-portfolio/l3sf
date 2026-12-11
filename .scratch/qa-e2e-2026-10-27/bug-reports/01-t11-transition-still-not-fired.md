# Bug: T11 transition not fired after implement completes

**Status:** FIXED (2026-10-27)
**Fix commits:** `1389fbe`, `75511c1`
**Severity:** Critical — blocked the entire CI/review/verify/merge pipeline

## Description

After the implement role completed its work and committed changes, the ticket stayed at `ready-to-implement` instead of transitioning to `ready-for-ci` via T11. The role wrote its audit note through `append_audit` and stopped — the envelope it was supposed to submit never carried a commit the engine would accept.

## Root cause

Two independent defects in the binding-refresh corridor, both reachable only when the implement role re-dispatches on a ticket whose implementation is already committed.

**1. The completeness guard could not tell a replacement from a refresh.**

The guard (`t11-commit-carries-implementation-guard`) reads the diff between the spawn-time HEAD and the proposed commit. When that diff carries no implementation-bearing path, it refuses the T11 proposal. That is correct for the case the guard was written for — an audit-only commit that *replaces* the implementation — but it also refuses the binding refresh, where the implementation sits in the parent commit and the new commit adds only the engine's dirty ticket body.

The two cases are distinguishable by the spawn-time HEAD's own contents. The guard did not look there.

**2. The role had no way to amend.**

The implement prompt says a re-dispatch that finds the implementation already in HEAD "amends that commit (binding refresh)". The `create_commit` tool had no amend option, and `git` was not in the role's command allowlist, so the instruction had no executable form. The role fell back to `create_commit` with a fresh commit, which lands in defect 1's refusal path. The ticket looped: implement → refusal → implement → refusal.

The newness guard compounded it. A proposed SHA equal to the spawn-time HEAD was refused as "create_commit never produced a new commit in this dispatch" — correct for a stale envelope, wrong for an amended commit, where the SHA equals the current HEAD by construction.

## Fix

- `lib/engine/seams/workspace/local.ts` — `commit()` gained an `amend` option (`git commit --amend`).
- `lib/engine/seams/workspace.ts`, `workspace/pinned.ts`, `workspace/worktree.ts` — the `amend` parameter threaded through the seam interface.
- `lib/engine/seams/tools.ts` — `create_commit` accepts `amend: true`.
- `lib/engine/seams/repository/local.ts` — `commitFiles(sha)` added, so a guard can read a commit's own file list.
- `lib/engine/verbs/dispatch.ts` — the completeness guard now distinguishes a binding refresh (spawn-time HEAD already carries implementation) from a replacement (it does not), and the newness guard accepts a proposed SHA equal to the current HEAD.
- `lib/engine/langgraph/prompts/l3sf-implement.md` — the binding-refresh instruction now names the executable form (`amend: true`).

## Verification

Unit suite: 1927 tests pass, `npx tsc --noEmit` clean.

Live sweep (`/tmp/qa-todo-app`, `todo-app/04`, Ornith-1.5-35B-A3B-GQUF-Q4_K_M @ lemonade):

| Transition | Result |
|---|---|
| T02 | PASS |
| T06 | PASS (fast-forward via spec-probe) |
| T08 | PASS |
| **T11** | **PASS** — `ready-to-implement` → `ready-for-ci`, commit `6b972a47` recorded |
| T13 | PASS |
| T18 | PASS — review approved, 0 blocking findings |
| T23 | PASS — verify blocked on out-of-scope criteria |
| T26 | PASS — ship |
| **T28** | **PASS** — `ready-to-merge` → `done` |

The ticket reached `done` with no manual status edit. Before the fix the same ticket could not get past T11.
