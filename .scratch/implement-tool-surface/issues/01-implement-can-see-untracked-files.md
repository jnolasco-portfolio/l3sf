# The implement role can see the working tree's untracked files

**Status:** done

**Source:** `/home/jnolasco/.opencode/plan/implementation-workflow-stability.md` (durable plan, Phase 2)

**Blocked by:** None

**What to build:** The implement role can ask the working tree what it carries — tracked and untracked — instead of guessing. The commit it lands carries every file the implementation needs, and the role can see the list.

**Live evidence (2026-10-20, the sweep `qa-e2e-quick-2026-10-20-ling`, ticket 04):** the implement dispatch's own words, from the trace:

```
[typed-tool-loop] step 31 finish=tool-calls tools=run_tests
  text="The diff shows other tickets' files and node_modules changes that I must NOT stage.
        Let me check the full git status including untracked files."
[typed-tool-loop] step 32 finish=tool-calls tools=inspect_git_diff
  text="I can't run git directly, but `create_commit` accepts `paths` to scope staging.
        Let me identify exactly which files I need to stage."
```

The role wanted the untracked file list. `inspect_git_diff` does not report untracked files, `run_tests` cannot run `git` (the test-runner allowlist refuses it), and there was no tool that could. The role read the diff, inferred what was untracked from it, and got it wrong: the ticket's own test file was left out of the commit, and the verify step then reported "17/17 green against commit 4c51018" where seven of the seventeen cases came from the file that commit did not contain.

**Root shape:** the engine has the data. The `Workspace` seam's `workingTreeStatus` returns the tracked and untracked paths, and the T11 commit-completeness guard consumes it — but no tool exposed it to the role. The role's only window onto the tree was a diff of tracked changes.

**Acceptance criteria:**

1. A `git_status` tool reports the working tree's changed paths, each marked tracked or untracked.
2. The tool is bound in the engine's wired catalog, and the implement role declares it.
3. The report is bounded. A tree with thousands of paths must not blow up the role's context.
4. The dependency and build directories are not reported. A tree with an unignored `node_modules/` must not cost thousands of lines.
5. A tree that is not a git repository reports that, rather than failing opaquely.
6. The implement role's prompt names the tool and says what it is for.
7. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The report says which paths changed, not what is in them. A role that needs to know whether an untracked file is its own work still has to read it.
- The report is relative to the repository root, not the workspace root. A role reasoning about a subdirectory has to relate the two.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `1bc9c13` (fix(engine): the implement role can see the working tree's untracked files (implement-tool-surface/01)). The acceptance criteria were verified against the current tree.
