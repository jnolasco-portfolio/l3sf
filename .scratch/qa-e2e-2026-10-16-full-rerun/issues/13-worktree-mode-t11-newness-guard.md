# 13: evaluate the T11 guards against the worker's own tree — the Workspace seam reports the spawn-time HEAD for worktree routing (closes O2)

**What to build:** rerun tickets 06/07 enforce two integrity guards at the dispatch verb: the implement envelope's `commit_sha` must be a new commit descended from the spawn-time HEAD (06), and the review's last T11 `[commit: …]` binding must equal the current HEAD (07). Both are currently **skipped under `l3sf.config.json` `workspace.kind: "worktree"` routing** (recorded via ticket 11's guard-skip notes) because the verb can only see the dispatch cwd's HEAD, while the implement agent commits inside `<L3SF_HOME>/.worktrees/<feature>/<NN>/` on branch `l3sf/<feature>-<nn>` — bug 06's fabricated/pinned-SHA class is still open in that configuration. Fix by making the reference tree the one the worker actually commits in:

1. `Workspace` gains `workingHeadSha(): Promise<string | null>` — the commit SHA at the tree the worker commits in. `LocalWorkspace` resolves it at `this.path` (via the gated `run`, null on failure/non-repo); `WorktreeWorkspace` delegates to the worktree-rooted `LocalWorkspace`.
2. The dispatch verb, for role `implement`/`review`, opens the per-dispatch worker workspace through the existing `buildDispatchWorkspace` factory **before** `runAgentFn` (idempotent: a pre-existing worktree is reused, so a crashed run resumes, and the subgraph's own surface resolution opens the same tree again). Capture seed: a fresh worktree's HEAD is its branch base; a reused worktree's HEAD is the last run's tip — the descendant-of-spawn-HEAD predicate stays correct for both.
3. `dispatchUnderLock` threads an optional `l3sfHomeOverride` test seam (matching `RunAgentInput.l3sfHomeOverride`) so tests pin `.worktrees/` to a temp root.
4. Guard semantics after this ticket: the newness guard skips **only** the replay cassette (its note loses the worktree cause); the staleness guard never skips (live in local, worktree, and replay); a null `workingHeadSha` (non-git target) no-ops both guards as today.

**Blocked by:** 11, 12 (restructures the same guard block; the note-event mechanism and replay-live staleness define the contract this narrows).

**Status:** done

- [x] `Workspace.workingHeadSha()` exists; `LocalWorkspace` returns the correct SHA for a git repo and `null` for a non-git directory; `WorktreeWorkspace` returns the worktree's HEAD.
- [x] Implement dispatch under worktree routing with a genuine in-worktree commit applies T11 (the override commits inside the worktree).
- [x] Implement dispatch under worktree routing pinning the worktree's spawn-time HEAD is refused with the typed refusal naming both SHAs; no note event, no transition.
- [x] Review dispatch under worktree routing with a stale binding (binding names a main-repo commit the worktree tree does not carry) is refused; a binding equal to the worktree HEAD applies T18; no guard-skip note in either case.
- [x] Skip notes after this ticket: implement + replay → one note with only the `replay cassette` cause; review → no skip notes at all (worktree cause removed); live local behavior unchanged.
- [x] The CLI replay walk / smoke / transition-matrix suites stay green (they run local routing and non-git replay dirs).

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
