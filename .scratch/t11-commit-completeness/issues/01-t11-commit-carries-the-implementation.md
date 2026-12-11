# The T11 commit must carry the ticket's implementation

**Status:** done

**What to build:** a deterministic guard at the T11 gate that refuses an implement proposal whose worker tree still carries files the proposed commit does not contain, plus the prompt fold-in that tells the implement role the commit carries every file the implementation needs.

**Live evidence (sweep qa-e2e-quick-2026-10-20-ling, ticket 04, dispatch 3):** the dispatch's T11 reason reads "FR-2 HTTP API was already implemented in src/server.ts, src/todos.ts, src/storage.ts, and tests/server.test.ts … Fix applied, all 17 tests green, single commit made [commit: 4c51018]". The commit `4c51018` contains exactly one file: `src/server.ts`. `tests/server.test.ts` was never committed — it sat untracked in the working tree for the rest of the sweep. The verify step then reported "17/17 node --test green against commit 4c51018" and passed every criterion AC-8..AC-12, but 7 of those 17 cases came from the uncommitted file. The exact-commit pin (`l3sf-verify.md` § Envelope rules) asserts the commit under test; nothing checked that the tree under test matched that commit, so the pin described a tree the commit could not reproduce.

**Root shape:** the T11 newness guard (`t11-commit-newness-guard` in `lib/engine/verbs/dispatch.ts`) checks that the commit is new, descends from the spawn-time HEAD, and resolves to a commit object. It does not check that the commit *contains* the implementation. The implement role is told to scope staging with `paths: [...]` "when the working tree has noise" — and the sweep's dispatch read the ticket's own test file as noise and left it out. The pin then described a tree the commit did not carry.

**Fix (three parts, one home each):**

1. **Engine guard.** A new module classifies the worker tree's uncommitted paths into **implementation drift** and **noise**, and the dispatch refuses a T11 proposal when drift exists, naming the files and the remedy. The classification rules (documented in the module):
   - noise wins: any path with a dot segment (`.git/`, `.scratch/`, dotfiles) and the dependency/build directories `node_modules/`, `dist/`, `build/`, `coverage/`, `out/`, `vendor/`;
   - a modification to a tracked file is drift;
   - an untracked file under a subdirectory whose extension is a source extension is drift.
2. **Prompt fold-in.** `l3sf-implement.md`'s commit rule states that the commit carries every file the implementation needs, tests included, and that `paths:` scoping excludes the noise the dispatch did not write. One insertion site per rule; no new section.
3. **Vocabulary.** `GLOSSARY.md` gains the **Commit-completeness guard** entry (the repo's convention is that each engine guard is defined there).

**Acceptance criteria:**

1. `lib/engine/t11-commit-completeness.ts` exports the porcelain-status parser and the drift classifier, each with the rules above documented at the site. A tracked modification and an untracked `tests/server.test.ts` classify as drift; `node_modules/`, `.scratch/`, `.todo.json`, and an untracked root-level file do not.
2. The `Workspace` seam gains `workingTreeStatus(base?)`; `LocalWorkspace` implements it with two git reads (the untracked paths from `git status --porcelain -z`, the tracked ones from `git diff --name-only <base>`), expanding a collapsed untracked directory only when it is not noise; `WorktreeWorkspace` delegates to the worktree-rooted workspace. An empty list means the tree matches the base; `null` means the engine cannot evaluate (a non-git tree, a denied command, a non-zero exit) — the guard records a note in that case instead of passing silently.
3. The dispatch refuses a T11 proposal whose worker tree carries drift **relative to the proposed commit**: the refusal names the files, the ticket stays at `ready-to-implement`, no T11 event is recorded, and the rejection is audited with `operation_id: "t11-commit-completeness-guard"`.
4. Under a replay cassette the guard is skipped and the skip is visible as its own note event in the ticket's audit (one skip note per skipped implement guard).
5. `l3sf-implement.md` states at the existing commit rule that the commit carries every file the implementation needs — including the tests — and that `paths:` scoping excludes the noise the dispatch did not write. One source-pin test in `tests/agent-frontmatter-audit.test.ts` (sibling pin style).
6. Gates green: `npx tsc --noEmit` → 0 errors; `npm test` → 0 fail.

**Known limitations (stated, not fixed here):**

- An untracked implementation file sitting directly at the repository root is not flagged (the classifier requires a directory component for untracked files). Tracked-file modifications are drift unless the path is noise.
- A tracked modification under a dot directory (`.github/workflows/ci.yml`) is noise, not drift: the dot rule must win there, because the ticket body the engine appends its audit rows to is a tracked file under `.scratch/` that every dispatch modifies.
- The check is repo-wide: a file outside the ticket's scope that the tree still carries also makes the pin unfaithful, and blocks the T11. The engine cannot know which uncommitted files belong to the ticket.
- The recovery is a new commit on top of the current HEAD — that commit is the ticket's implementation commit, and the earlier partial commit stays in the ticket's history. The prompt's amend path (Binding refresh) is dead under the T11 newness guard (an amended commit does not descend from the spawn-time HEAD); the prompt's completeness carve-out is what routes the agent around it.
- The untracked read enumerates the tree's untracked files; the dependency/build directories are excluded from the pathspec, so an unignored `node_modules/` costs one line, but a large unignored directory the noise list does not name is still enumerated.

**Constraint:** heavy-scope site (`lib/`) plus a prompt file — upstream implement flow (this ticket, per-ticket branch off `main`, two-axis review, ticket-cited commit).

**Related, recorded but not in scope:** the verify step still does not compare the tree it exercised against the pin, so drift introduced *after* T11 (a later ticket's commit landing in the same tree before this ticket's verify) is not caught. Fixing that belongs at the verify gate, where the role has no remedy for an uncommitted file.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `4e8d146` (fix(engine): the T11 commit must carry the implementation (t11-commit-completeness/01)). The acceptance criteria were verified against the current tree.
