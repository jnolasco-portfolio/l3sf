# Bug report 18 — the prompt's Binding-refresh path is unreachable: the T11 newness guard refuses both shapes

**Sweep:** `qa-e2e-quick-2026-10-20-ling` (round 3, ticket 07, implement dispatch 1), 2026-10-20
**Severity:** medium (the corridor stalls for one dispatch per occurrence; two of the round's three tickets hit it)
**Status:** OPEN — **needs an operator decision**: which contract yields, the prompt's or the guard's.

## What happened

Ticket 07 (FR-5: a missing `.todo.json` is treated as an empty list) needed no code — the behaviour is already implemented and covered by AC-2's test. The implement dispatch spent steps 9–23 on git archaeology trying to work out which commit it could bind, then emitted a T11 envelope pinning the spawn-time HEAD:

```
implement commit_sha '5a94e15' matches the spawn-time HEAD '5a94e15' — create_commit never produced a new commit in this dispatch. Re-run l3sf dispatch to let the implement agent commit.
```

That is the T11 newness guard (`t11-commit-newness-guard`, `lib/engine/verbs/dispatch.ts`), and it is right: the dispatch produced no commit. The prompt's answer to this situation is the **Binding refresh** corridor, in two places:

- `l3sf-implement.md` § Hard rules: "A re-dispatch that finds the implementation already in HEAD amends that commit (Binding refresh below) rather than adding another … stage the implementation files and amend that commit with the audit note so its SHA equals HEAD, then emit T11".
- `l3sf-implement.md` § Per-call directive, step 6: "Skip this step on a re-dispatch that finds the implementation already committed: amend that commit (Binding refresh) instead of creating a second one."

An amended commit does not descend from the spawn-time HEAD (git models an amend as a sibling, not a descendant), so the newness guard refuses it as well:

```
implement commit_sha '<sha>' does not descend from the spawn-time HEAD '<spawn>'. Refusing the T11 proposal so the audit's commit binding stays truthful.
```

Both shapes the prompt offers are refused. The dispatch's only way out is a new commit on top of HEAD — which the prompt forbids ("Never make more than one commit", "the ticket's implementation lands in exactly one commit").

## Evidence that the way out is the new commit

Two dispatches in this round found it and succeeded: ticket 06's third dispatch committed the AC-13 change **on top of** the previous HEAD, and ticket 07's second dispatch committed the ticket body on top of HEAD ("Binding refresh. FR-5 implementation already present in HEAD 5a94e15; the only in-scope file missing from HEAD was the ticket body, which this dispatch committed"). Both landed a T11 the guards accepted. The sweep's `answer-gate --rationale` supplied the instruction in each case.

## The conflict, stated

| Contract | Says | Where |
|---|---|---|
| The prompt's binding refresh | amend the commit that is already in HEAD | `l3sf-implement.md` § Hard rules, § Per-call directive step 6 |
| The T11 newness guard | the pinned commit must be new in this dispatch and descend from the spawn-time HEAD | `lib/engine/verbs/dispatch.ts` (`t11-commit-newness-guard`) |
| The prompt's one-commit rule | the ticket's implementation lands in exactly one commit | `l3sf-implement.md` § Hard rules |

The guard was added deliberately (rerun ticket 06: an implement dispatch pinned the pre-existing spec commit as `commit_sha` and the engine recorded T11, corrupting the audit's binding the review later trusted). The guard is doing its job; the prompt is pointing at a path the guard closed.

## Two ways to reconcile it — the choice is the operator's

**(a) Engine: let the guard accept an amended HEAD.** Accept `sha` when it is a sibling of the spawn-time HEAD (its parent is the spawn HEAD's parent) and its tree carries the spawn HEAD's changes — that is exactly what `git commit --amend` produces. The guard's purpose (no stale or fabricated SHA) is preserved: the commit is still one this dispatch produced, and it still descends from the spawn-time *content*. This keeps "one commit per ticket" true and makes the prompt's Binding refresh executable. Cost: a change to a guard that exists because of a real defect, so it needs its own careful review (the sibling test must not admit an arbitrary stale sibling).

**(b) Prompt: state what the engine accepts.** Replace the amend instruction with the observed behaviour — a re-dispatch that finds the implementation already in HEAD commits the ticket's remaining work on top of it, and the newest commit is the ticket's implementation commit. Cheap, no engine risk, but it gives up "one commit per ticket" in the re-dispatch corridor (the history already shows it: ticket 03 carries four implementation commits).

The completeness fix landed this round (`t11-commit-completeness/01`) already routes around the conflict in one place: the prompt's completeness carve-out tells the role to commit on top of HEAD after a `t11-commit-completeness-guard` rejection. That carve-out is the same instruction as (b), applied to one trigger. Generalising it to the binding-refresh trigger is (b) at the cost of one sentence.

## Related observation from the same dispatch

Before pinning HEAD, the model spent fifteen consecutive steps on git archaeology (`inspect_git_diff` ×14, `run_tests`, `read_file`) trying to decide whether HEAD was a merge commit and therefore whether it could amend. The step ceiling (`STEP_CEILING = 40`) is the only backstop. The sweep ended the loop with an `answer-gate` rationale, but the role has no instruction that says "the commit topology is not your decision — do the work and report a SHA". Recorded as a residual, not a defect.
