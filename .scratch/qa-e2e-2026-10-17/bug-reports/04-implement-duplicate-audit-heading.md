# Bug 04: Implement's "## Audit appendix" instruction lets the agent create a second `## Audit` heading, bricking the ticket

**Severity:** High

**Discovered in:** live C5 corridor, ticket `04` (`feature=list-ux`), 2026-10-17,
after the T14 rework dispatch round

## Repro

1. Live implement (Ornith route), T14 rework round on ticket 04. The prompt
   (`lib/engine/langgraph/prompts/l3sf-implement.md` step 4, "Commit once")
   says to stage "the ticket body at
   `.scratch/<feature>/issues/<NN>-<slug>.md` (initial state + **this commit's
   `## Audit` appendix**)".
2. The agent interprets "`## Audit` appendix" as a new Markdown section and
   appends a **second `## Audit` heading** (with a `### T14 rework` recap) to
   the ticket file, then commits it (`99a9d59`).
3. Every later dispatch refuses:
   `DISPATCH_REJECTED "... has a malformed '## Audit' section"`. The ticket is
   bricked at `ready-for-review` — the state machine has no recovery role for
   a corrupted file, and the audit writer only appends
   inside the first `## Audit`.

Evidence: `/tmp/qa-todo-app` ticket
`.scratch/list-ux/issues/04-fr-2-...md` contains `## Audit` at line 17 (the
real event log) and line 35 (the injected recap), both in commit `99a9d59`.

## Root cause

Prompt ambiguity, not malice. The instruction "initial state + this commit's
`## Audit` appendix" does not state that the appendix must be **events appended
inside the existing single `## Audit` block** and that a second `## Audit`
heading bricks the ticket. Nothing in the role's hard rules covers it
("Never edit the ticket" lives in refine's prompt, not implement's — implement
is expected to touch the ticket body as part of the commit convention).

## Impact

- One malformed write permanently bricks the ticket; recovery requires
  hand-surgery on the file (engine-level routing cannot reach it).
- Engine parse of the follow-up refusal is correct but immaterial — the write
  happens before it, unreviewed.

## Suggested fix

Prompt-file edit (writing-for-agents gate):

1. In `l3sf-implement.md` step 4 ("Commit once"), state the target: append this
   commit's audit note as **event rows inside the ticket's existing single
   `## Audit` block**; never add a second `## Audit` heading — the ticket
   parser refuses any ticket file with more than one, which bricks the ticket
   for every later dispatch.
2. Prune the phrasing "(initial state + this commit's `## Audit` appendix)" in
   favor of the same rule.

Optional follow-up (out of this sweep's prompt-only scope): a parity check on
the workspace-write path (re-parse the ticket file after implement's writes and
refuse the envelope on corruption, so the write-rejection is prevented
before it bricks).

## Related

Family with bugs 01/02/03 — prompt instruction underdetermining a parser-relevant
shape. Distinct engine-consequence: this one corrupts durable ticket state.
