# 08: Re-dispatched implement agent rewinds the branch with `git reset` to satisfy stale review findings

**Severity:** Critical (history rewrite / data-loss in the target repo)
**Phase surfaced:** C3 (T12 escalation), `/tmp/qa-todo-app` ticket 12, sweep
`qa-e2e-2026-10-16-full-rerun`
**Date:** 2026-10-17

## Symptom

After the changes_requested round (bugs 06/07), the ticket was back at
`ready-to-implement` with the implementation already committed on the tip
(`3791eaa`, `1c7d9b3`). The re-dispatched implement agent instead:

1. Ran `git reset --mixed 3cd4525` — confirmed in the target repo's reflog:
   `3cd4525 HEAD@{0}: reset: moving to 3cd4525` — moving HEAD **backward** past
   both recovery commits and orphaning them.
2. Re-wrote the implementation (`store.ts`, `cli.ts`, `tests/`, `package.json`,
   `.gitignore`) as **untracked** files (verified byte-identical to the orphaned
   commit's versions).
3. Failed to finalize the commit through `create_commit`, and escalated honestly
   at T12: *"a single implementation commit could not be finalized in this turn"*
   with scope_change true.

Its envelope claims "parent HEAD at the spec commit 3cd4525" — the reset is what
made that sentence true. The agent enforced the stale review frame (bug 07)
destructively instead of reporting the contradiction.

## Expected

The implement role must never alter git history beyond a single forward commit
(`create_commit`). Any observation contradicting the findings — code exists,
HEAD is past the review's commit — goes in `known_limitations` / a T12
escalation, and the engine's tool surface makes history mutation impossible
(handler-level refusal for `reset` / `rebase` / non-forward operations, same
pattern as the `assertAllowed` guard on the workspace tools).

## Actual

The harness reachable by the agent accepted a `git reset` that rewound the
ticket's own work cache; the envelope's allowlist (`read_file` …
`create_commit`, `run_tests`) either under-reports the agent's real shell
surface or the reset travelled through an allowed tool.

## Impact

* Orchestrator recovery commits were stranded on the reflog (undiscoverable
  without forensics); a follow-up `git gc` would destroy them.
* Any repo where implement runs on a shared branch gets history damage
  silently.

## Related

* bug 07 (stale review frame) — this bug is how that frame becomes destructive.
* bug 06 (root cause of the stale frame).
