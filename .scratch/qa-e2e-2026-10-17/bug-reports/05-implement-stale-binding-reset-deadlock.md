# Bug 05: Implement cannot produce a fresh T11 binding on an already-clean tree — the T14 reset corridor dead-ends at awaiting-human-decision

**Severity:** High

**Discovered in:** live C5 corridor, ticket `04` (`feature=list-ux`), 2026-10-17,
twice (`evt-dispatch-0010`, `evt-dispatch-0011`)

## Repro

1. Ticket's implementation commit comes after a drift incident where the tree
   gets restored — in our case: a T14 reset (CI failed), then implement
   committed the rework (`99a9d59`), and afterward HEAD was reset
   `--hard` to `99a9d59` (fixture prep) so the tracked tree matched.
2. When the tree at HEAD already carries the implementation and the working
   tree is clean but the ticket's last T11 binding still names the pre-reset
   commit (`64ea11b`), dispatch routes to implement.
3. Implement's honest answer: "No implementation change could be committed:
   the FR-2 implementation already exists in HEAD and the working tree is
   clean with no pending changes to stage" — `scope_change=true` → T12 →
   `awaiting-human-decision`.
4. `answer-gate iterate` (T24) → ready-to-implement → re-dispatch → the SAME
   T12 loop. The corridor dead-ends: review was refused on the stale T11
   binding ("Re-run l3sf dispatch so the implement agent commits the
   implementation under review") and implement cannot produce a fresh commit
   because the prompt forbids a second commit and gives no guidance for the
   "implementation is already at HEAD" case.

## Root cause

`lib/engine/langgraph/prompts/l3sf-implement.md` conflates two constraints:

- "Never make more than one commit. Everything lands in a single
  implementation commit; the CI gate and the review track a single SHA." — no
  carve-out exists for the post-reset binding-refresh case.
- The envelope's honest no-changes answer is `scope_change=true` — correct
  only when the WORK is done and reviewable; when the ticket just needs its
  binding refreshed, `scope_change` routes the ticket to `awaiting-human-decision`
  where iterate cannot help (the agent will return the same scope_change) and
  reject would kill a finished implementation.

## Impact

- Any ticket that went through the reset corridor (or whose binding truthfully
  followed a tree state adjustment) can never leave
  `awaiting-human-decision` without an out-of-band recovery — the review role
  cannot run (stale-binding refusal stays permanent).
- Iterate-limited gates become cargo loops: every iterate dispatch burns a full
  implement tool-loop to restate the same `scope_change` — it is the only
  answer available to the model in the current prompt.

## Suggested fix

Prompt-file edit (writing-for-agents gate):

1. In "Commit once"/"Never make more than one commit", state the rule's true
   boundary: per-dispatch, the implementation lands in exactly one commit;
   when the implementation is already in HEAD but the ticket's last T11
   binding names an older commit (T14 reset corridor), stage and **amend** the
   implementation commit with the audit note so the binding matches HEAD — a
   scope_change reply is for real scope divergence, not a binding refresh.
2. Where `scope_change` is described, prune the wording that makes
   `scope_change=true` the only honest answer; a binding refresh is neither a
   scope change nor a no-changes envelope.

No engine-code change — the state machine's T24/T12/T17 routes are already
sound: the deadlock lives in the prompt's missing recovery instruction.

## Related

The bug-07 fix (`07-refuse-review-on-stale-t11-binding`) is what surfaces this:
the refusal is protective; the missing piece is the recovery instruction on the
implement side. Same family as bug 02 — write-surface robustness.
