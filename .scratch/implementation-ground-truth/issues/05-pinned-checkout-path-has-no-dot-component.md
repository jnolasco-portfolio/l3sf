# The pinned checkout's path has no dot-directory component

**Status:** done

**Source:** `/home/jnolasco/.opencode/plan/implementation-workflow-stability.md` (durable plan, Phase 1)

**Blocked by:** None

**What to build:** The checkout the verify dispatch and the CI gate execute in sits at a path a target's own code can serve files from. A path component that starts with a dot breaks the common Express idiom.

**Live evidence (2026-10-20, the measurement run against the todo-app's FR-3 ticket, the CI gate):** the implement dispatch landed its commit and the CI gate then failed it:

```
T14 | step 'test' (kind: test) failed with exit code 1; classified test
```

The tree was fine. The same commit, checked out at a path with no dot component, passes 19 of 19. The difference is the path:

```
$ cd /tmp/opencode/pin-checkout2          # no dot component
GET /          -> 200
GET /static/app.js -> 200

$ cd <DSF_HOME>/.worktrees/pinned/probe   # .worktrees
GET /          -> 404   NotFoundError, from send/index.js:861
GET /static/app.js -> 200
```

**Root shape:** the `send` module that Express's `res.sendFile` delegates to refuses a path with a dot-directory component when no `root` option is given — the default `dotfiles` behaviour is to ignore such paths, and ignoring a path means refusing it with a 404. `express.static` is unaffected, because it resolves relative to its root and the dot component is above the root.

The engine put the checkout at `<DSF_HOME>/.worktrees/pinned/<sha>/`. The `.worktrees` component is above the target's own root, so every `res.sendFile` in the target fails, while every `express.static` works. The target's code is correct; the engine chose a path the target cannot serve from.

**Why this matters beyond Express.** The rule is general: a path component starting with a dot is refused by a common serving idiom, and a verification checkout is exactly the kind of path a target serves files out of. The engine does not get to decide that a target's code is wrong.

**Acceptance criteria:**

1. The pinned checkout's path has no component that starts with a dot.
2. The checkout is created outside the target's working tree, so it does not appear in the target's `git status` and is not mistaken for the target's own work.
3. The checkout is removed when the dispatch ends, including when the dispatch fails.
4. A test pins the property: the path the checkout is created at has no dot component.
5. The per-ticket worktree routing, which uses the same `.worktrees` convention, is either fixed the same way or recorded as a known limitation with the reason.

**Known limitations (stated, not fixed here):**

- The checkout lives in the operating system's temporary directory. A system whose temporary directory itself has a dot component would reintroduce the defect. The test pins the property for the configured temporary directory.
- The per-ticket worktree routing keeps the `.worktrees` convention. A target that serves files with `res.sendFile` and runs under `workspace.kind: "worktree"` hits the same defect. That is a separate change.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `b294940` (fix(engine): the pinned checkout's path has no dot-directory component (implementation-ground-truth/05)). The acceptance criteria were verified against the current tree.
