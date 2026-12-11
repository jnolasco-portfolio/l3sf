# Bug report 15 — the T11 commit did not carry the ticket's implementation, so the verification pin described a tree the commit could not reproduce

**Sweep:** `qa-e2e-quick-2026-10-20-ling` (ticket 04, third implement dispatch), 2026-10-20
**Severity:** high (the verification's headline evidence — "17/17 green against commit `4c51018`" — was materially false; 7 of the 17 cases came from a file the pinned commit did not contain)
**Status:** OPEN at report time — routed upstream as `t11-commit-completeness/01`

## What happened

The ticket-04 implement dispatch's T11 reason reads:

> FR-2 HTTP API was already implemented in src/server.ts, src/todos.ts, src/storage.ts, and tests/server.test.ts, but the suite had 2 failing tests (AC-10, AC-12) … Fix applied, all 17 tests green, single commit made. [commit: 4c51018]

Commit `4c51018` contains exactly one file: `src/server.ts`. `tests/server.test.ts` — the ticket's own test file — was never committed. It stayed untracked in the working tree for the rest of the sweep, and the operator had to commit it by hand before the next round could start from a clean tree.

The verify step then reported "17/17 node --test green against commit `4c51018`" and passed AC-8..AC-12 on that basis. Seven of the seventeen cases existed only because an uncommitted file was in the tree. The exact-commit pin — the contract that says verification runs against the commit recorded in the T11 audit event — described a tree the commit could not reproduce. A reader of the audit trail, or a merge that trusted the pin, would have merged a commit that carried no test for the feature it implemented.

## Root cause

Two gaps, one cause:

- The T11 newness guard (`t11-commit-newness-guard`, `lib/engine/verbs/dispatch.ts`) checks that the commit is new, descends from the spawn-time HEAD, and resolves to a commit object. It never checks that the commit *contains* the implementation.
- `l3sf-implement.md` tells the role to scope staging with `paths: [...]` "when the working tree has noise (`.env`, `.scratch`, scaffold the agent didn't touch)". The dispatch read the ticket's own test file as noise and left it out of the commit. The prompt never says that a file the dispatch wrote belongs in the commit.

Nothing downstream could catch it: the review role is read-only, the verify role's contract checks the SHA and the per-criterion verdicts, and the merge guard re-checks the same SHA.

## Fix

Routed upstream as `t11-commit-completeness/01`:

1. **Engine guard** — a new module classifies the worker tree's uncommitted paths into implementation drift and noise, and the dispatch refuses a T11 proposal when drift exists, naming the files and the remedy. The tree is compared against the *proposed* commit, not against HEAD, so a dispatch that made two commits and pinned the earlier one is caught too. The ticket stays at `ready-to-implement`; the rejection is audited as `t11-commit-completeness-guard`.
2. **Prompt fold-in** — `l3sf-implement.md` states that the commit carries every file the implementation needs, including the tests, and that `paths:` scoping excludes the noise the dispatch did not write.
3. **Vocabulary** — `GLOSSARY.md` gains the **Commit-completeness guard** entry.

Run against the sweep's own target, the guard's drift set for base commit `4c51018` is exactly `['tests/server.test.ts']` — the file the ticket-04 dispatch left uncommitted. Against the target's current HEAD the drift set is empty.

## Known limitations of the fix

- An untracked implementation file sitting directly at the repository root is not flagged (the classifier requires a directory component for untracked files). Tracked-file modifications are drift unless the path is noise.
- The check is repo-wide: a file outside the ticket's scope that the tree still carries also blocks the T11.
- The recovery is a new commit on top of the current HEAD; the prompt's amend path is dead under the T11 newness guard (an amended commit does not descend from the spawn-time HEAD), so the prompt's completeness carve-out routes the agent around it.

## Operator action taken in the target app

`tests/server.test.ts` was committed to the target as `bda68e4` ("test(todo-app/04): add HTTP API tests for FR-2 (sweep artifact, left uncommitted by the ticket-04 implement dispatch)") so the next round starts from a clean tree. The sweep's throwaway helper scripts (`_mk.mjs`, `_patch*.mjs`, `_probe*.mjs`) and the runtime `.todo.json` were removed.
