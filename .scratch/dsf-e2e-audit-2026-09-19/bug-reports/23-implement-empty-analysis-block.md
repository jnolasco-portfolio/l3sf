# Bug report: implement T11 rejected — worker emitted no `implement_analysis` (no commit, no scope-change block)

## Summary

Phase D ticket 01 implement on run16 (2026-09-21, 09:43:22Z): the implement
worker returned an envelope that extracted cleanly but had **no
`implement_analysis` block populated**. The dispatch gate refused:

```
DISPATCH_REJECTED — transition T11 requires a populated
agent_result.implement_analysis (Implement must describe the commit it
made or the scope change that stopped it)
```

(`e2e/logs/invocations/D/033-dispatch.stderr`.)

The blank-slate git driver patch from ticket 20 ensured a fresh `.git` so
the implement worker *can* `git commit` cleanly, but it cannot force the
worker to actually commit *something* or to emit a `scope_change` block on
no-op. run16's LLM apparently decided there was nothing to do for
`01-project-bootstrap` (Express skeleton + `/healthz`) and returned an
empty envelope — neither `commits: [...]` nor `scope_change: { ... }`.

The dispatch gate is correct: it refuses on empty `implement_analysis`.
The bug is the prompt never instructs the worker that **one of the two
blocks is mandatory**, including for "no changes" cases.

## Expected behavior

`implement_analysis` is always populated with exactly one of:
- `commits: [{ sha, message, files_changed }]` — the implementation commit
  the worker made, or
- `scope_change: { true, scope_change_reason: "..." }` — a T12 stop because
  the spec could not be honored in scope.

A worker that decides "no changes needed" must use the `scope_change`
branch with a reason — never an empty `implement_analysis`.

## Root cause

`agents/dsf-implement.md` step 8 instructs the worker to "Fill
`implement_analysis`" and step 5/7 describe the scope-change path, but
the prompt never says one block is *required*. The LLM's "no changes"
silently slipped through as an empty analysis.

## Fix

Add a Hard rule to `agents/dsf-implement.md`:

> **Never return an empty `implement_analysis`.** Every implement envelope
> must populate exactly one of `commits` (one entry, the SHA from
> `git rev-parse HEAD`) or `scope_change: { true, scope_change_reason }`.
> An honest "no changes" answer is `scope_change`, not an empty block.

Also add the same discipline sentence to `agents/dsf-refine.md`,
`agents/dsf-review.md`, and `agents/dsf-verify.md` for the relevant
analysis blocks (`refine_analysis`, `review_analysis`, `verification_analysis`)
so the rule generalizes across roles.

Add an audit test in `tests/agent-frontmatter-audit.test.ts` that asserts
every DSF role agent's emit step carries an explicit "always populate
<role>_analysis" sentence.

## Source location

- `agents/dsf-implement.md` — Hard rule.
- `tests/agent-frontmatter-audit.test.ts` — assert prompt discipline.
- (Optional follow-up) `lib/engine/verbs/dispatch.ts` — already rejects
  empty `implement_analysis` for T11; no engine change needed.

## Related

- Ticket 20 (blank-slate git re-init): resolved the *git-history* half
  of the implement stall; this bug is the orthogonal *envelope-population*
  half.
- run13/14 implement_analysis missing: same shape, different root (stale
  git history vs empty envelope).
