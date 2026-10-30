# The T11 binding must name a commit that carries the implementation

**Status:** done

**Source:** `/home/jnolasco/.opencode/plan/implementation-workflow-stability.md` (durable plan, Phase 1)

**Blocked by:** None

**What to build:** The commit the T11 event names must change something other than the ticket's own body. A commit that carries only an audit row is not an implementation, and the verification's pin must not describe it.

**Live evidence (2026-10-20, the measurement run against the todo-app's FR-3 ticket, the review dispatch):** the implement dispatch landed its implementation as commit `16c09a5`. The CI gate then failed the ticket, and the engine wrote a T14 audit row into the ticket body. The implement re-dispatch found the implementation already in HEAD, so it took the binding-refresh path. It committed the dirty ticket body and proposed that commit:

```
$ git show --stat 0d1ee27
 .../05-fr-3-express-serves-static-assets-at-and-static-app-js.md | 3 +++
 1 file changed, 3 insertions(+)
```

One file. The ticket body. Three lines. The commit's own message says `[commit: 16c09a5859d93cde9a1e9b7ca93360444a95e38a; …]` — it names a different SHA from the one it is.

The review dispatch caught it: "The recorded T11 implementation SHA `0d1ee27` is an **audit-only commit** — its parent is exactly `16c09a58`".

**Root shape:** the T11 commit-completeness guard compares the working tree against the proposed commit and refuses when the tree still carries files the commit does not. It never looks at what the commit itself changed. A commit that carries nothing but a ticket-body edit leaves a clean tree, so the guard passes it, and the T11 event names it as the implementation commit.

The binding-refresh path made this reachable. The prompt tells the role to "amend that commit so its SHA equals HEAD" — and there is no amend. `create_commit` always creates a new commit. The engine's T14 audit row had left the tree dirty, so the new commit had exactly one thing to commit, and the role had no other route.

**This is the same class as bug 15.** The pin named a commit that did not carry the implementation; there, the commit was missing the test file, here, the commit carries nothing but the ticket body. The difference is that bug 15 was caught by the verification and this one by the review, and that bug 15's guard checks the tree while this one needs the commit.

**Acceptance criteria:**

1. The T11 guard checks what the proposed commit changed, not only what the tree still carries.
2. A proposed commit whose changes are all noise — the ticket body, the state directory, a dependency directory — is refused, and the refusal names the files the commit did change.
3. The refusal says what the role can do: the implementation must be in the commit the event names.
4. The workspace seam can report the paths a commit changed relative to another commit.
5. The guard's refusal is a typed rejection, audited like the other T11 guard refusals.
6. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The check is that the commit changes at least one path that is not noise. It does not check that the changed paths are the ones the envelope's `files_changed` names, so a commit carrying the wrong implementation still passes.
- The binding-refresh path still has no amend. With this guard in place, a refresh dispatch that cannot land the implementation in its commit is refused rather than silently binding an audit-only commit. Giving the role an amend is a separate change.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `a97fec3` (fix(engine): the T11 binding must name a commit that carries the implementation (implementation-ground-truth/06)). The acceptance criteria were verified against the current tree.
