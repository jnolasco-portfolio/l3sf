# The verify dispatch runs against a checkout of the pinned commit

**Status:** done

**Source:** `/home/jnolasco/.opencode/plan/implementation-workflow-stability.md` (durable plan, Phase 1)

**Blocked by:** None

**What to build:** The verify dispatch and the CI gate execute against a checkout of the commit the audit trail pins, not against the working tree. A file the working tree carries and the commit does not is invisible to the verification, so the verification's headline evidence cannot describe a tree the commit cannot reproduce.

**Live evidence (2026-10-20, the sweep `qa-e2e-quick-2026-10-20-ling`, ticket 04):** the implement dispatch's T11 reason reads "FR-2 HTTP API was already implemented in src/server.ts, src/todos.ts, src/storage.ts, and tests/server.test.ts … Fix applied, all 17 tests green, single commit made [commit: 4c51018]". Commit `4c51018` contains exactly one file, `src/server.ts`. The ticket's own test file was never committed.

The verify step then reported "17/17 node --test green against commit 4c51018" and passed AC-8 through AC-12 on that basis. Seven of the seventeen cases existed only because an uncommitted file sat in the working tree.

**The reproduction, 2026-10-20, against the real commit:**

```
$ git worktree add --detach /tmp/pin-checkout 4c51018
$ ls /tmp/pin-checkout/tests/
cli.test.ts                    # server.test.ts is absent — it was never committed
$ cd /tmp/pin-checkout && node --test
ℹ tests 10
ℹ pass 10
```

Ten, not seventeen. A checkout of the pinned commit makes the false claim structurally impossible: the verification would have seen ten cases, and the seven missing criteria would have been unrun rather than passed.

**Root shape:** the verify role has no git tool (`skills/dsf-verify/schemas.ts`), so it cannot check out the commit it claims to verify. The CI runner executes with `cwd` set to the working tree. The orchestrator's pin check compares the SHA in the audit against the SHA the envelope reports, and nothing observes the tree the commands ran in. The exact-commit pin is a string comparison on a self-report.

**Acceptance criteria:**

1. A workspace rooted at a checkout of a specific commit exists, and it is the tree of exactly that commit. A file the working tree carries and the commit does not is not readable through it.
2. The checkout's DSF state directory is the current one, so the verify role reads the live ticket with its audit trail and the live spec. The state directory is the only thing overlaid; the implementation is the pinned commit's.
3. A repository whose dependencies are not tracked gets them. A checkout of a commit in a repository that gitignores its dependency directory has no dependencies, and the verification's commands would fail before they ran. The dependencies are linked from the working tree.
4. The verify dispatch executes in the checkout. The CI gate's commands execute in the checkout too.
5. The checkout is removed when the dispatch ends, including when the dispatch fails.
6. A checkout that cannot be created refuses the dispatch with a typed error naming the cause. A verification that claims a pin it did not enforce is worse than no verification.
7. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The dependencies are linked from the working tree, so the verification runs against the working tree's installed dependencies rather than the commit's lockfile. A repository whose lockfile and installed dependencies disagree verifies against the installed ones. Installing from the lockfile is a separate change.
- The state overlay copies the state directory rather than sharing it, so a change the dispatch makes to the state is not visible to the working tree. The verify role is read-only, so nothing writes.
- The checkout is a git worktree of the target repository, so the target must be a git repository. A non-git target cannot have a pinned commit, and the verify dispatch refuses there.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `5eae58e` (fix(engine): the verify dispatch runs against a checkout of the pinned commit (implementation-ground-truth/04)). The acceptance criteria were verified against the current tree.
