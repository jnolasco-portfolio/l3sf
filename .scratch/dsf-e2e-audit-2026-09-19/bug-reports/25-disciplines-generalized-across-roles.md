# Bug report: tickets 22/23/24 all fix the same worker-emit gap — generalize the discipline rule to every role

## Summary

Run16/17 surfaced three defects at Phase D ticket 01, all of the same
shape — the worker's emit step produced an envelope that the engine
correctly refused:

- **Ticket 22 (run16)**: refine worker cited the input ticket path as
  evidence_ref (not produced by this dispatch). Fix: prompt forbids
  non-produced evidence_refs; engine's `allEvidenceResolved` continues
  to reject.
- **Ticket 23 (run16)**: implement worker emitted an envelope with no
  `implement_analysis` block. Fix: prompt requires exactly one of
  `commits` or `scope_change`; engine continues to refuse empty.
- **Ticket 24 (run17)**: implement worker emitted `output_artifacts[0]`
  as `{type:"commit", sha:"..."}` without `artifact_id`. Fix: schema
  preprocess auto-derives `artifact_id = "commit-<sha>"` for record
  types; explicit `artifact_id` preserved; commit without `sha` still
  refuses.

Three tickets, three different gates (T06 stale evidence, T11 empty
analysis, T11 envelope validation) — all the same root cause: the LLM
omitted a required field. The defensive pattern is consistent: a prompt
discipline rule + an engine check that holds the worker to it. Every
other role (triage, ci, review, verify, merge) has the same emit gap
risk, even if run17/18 haven't tripped it yet.

## Expected behavior

Every DSF role agent prompt carries three discipline rules:

1. **Never cite a non-produced artifact as evidence.** `evidence_refs[]`
   references only own `output_artifacts[]`.
2. **Never return an empty `<role>_analysis`.** Every envelope populates
   the analysis block.
3. **Every `output_artifacts[]` row must carry `artifact_id`.** Inline /
   canonical types include it explicitly; record types
   (commit/merge-record) auto-derive from `sha`.

The audit test asserts all three rules are present in every role prompt,
so a regression is caught at test time, not run time.

## Fix

- `agents/dsf-{triage,ci,review,verify,merge}.md` — append the three
  discipline rules to the Hard rules section (or create one for CI which
  had none).
- `tests/agent-frontmatter-audit.test.ts` — three new tests iterating
  every role, asserting each discipline rule is present.

## Source location

- `agents/dsf-triage.md`, `agents/dsf-ci.md`, `agents/dsf-review.md`,
  `agents/dsf-verify.md`, `agents/dsf-merge.md` — prompt discipline rules.
- `tests/agent-frontmatter-audit.test.ts` — three generalized tests.

## Related

- Tickets 22, 23, 24 — same root cause, one role each. Ticket 25
  generalizes preemptively so we don't keep playing whack-a-mole.
