# Bug report 14 — a dispatch that landed no commit had no legal envelope

**Sweep:** `qa-e2e-quick-2026-10-20-ling` (ticket 04, two implement dispatches), 2026-10-20
**Severity:** medium-high (the corridor could not bind a commit; the model was pushed into a schema-invalid shape)
**Status:** FIXED+MERGED — fix `0494520`, merge `f4144a4` (`implement-no-commit-envelope-pairing/01`, gates 1715/1715, two-axis review clean after fold-ins)

## What happened

Both dispatches exhausted the 40-step tool-loop budget without landing a commit. Each then emitted an envelope with `scope_change: false` and a null `commit_sha` — a combination `ImplementAnalysisSchema`'s refine forbids (`scope_change === false` requires a non-null commit SHA and a null `scope_change_reason`). The refusal named it: `implement_analysis must be mutually consistent: commit (scope_change=false) requires a non-null git-SHA commit_sha and a null scope_change_reason`.

The model had no legal way to say "no commit landed and no scope divergence": the schema offers exactly two shapes (a landed commit, or a scope change), and the prompt never stated the coupling that makes the pair legal.

## Fix

The Envelope-rules pairing rule now says `scope_change: false` asserts that a commit landed, so a dispatch that landed no commit reports `scope_change: true` with its reason and the T12 frame (`status: "human_decision_required"`, `proposed_state: "awaiting-human-decision"`, `commit_sha: null`). The adjacent no-changes list sanctions the hard-stop case (exhausted budget, a tool that cannot run here), states that the reason names the actual cause, and names the human remedy — a re-dispatch via `iterate`, not `approve_scope_change`, which would re-spec a ticket that was never out of scope and discard the paid work. The corrective prompt ties a null `commit_sha` to `scope_change: true` in one clause.

The first draft of the fix contradicted the two adjacent no-changes bullets (the review caught it): the fix re-opened the "voluntary no-changes" escape hatch that `implement-envelope-emit-discipline/01` had closed. The fold-in reconciled the bullets instead.
