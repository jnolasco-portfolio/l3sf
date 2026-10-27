# Bug report 08 — "honest no-changes" let implement dispatches exit before writing any code

**Sweep:** `qa-e2e-quick-2026-10-20-ling`, 2026-10-20
**Severity:** medium-high (four consecutive dispatches ended at the grounding→implementation boundary; the corridor could not reach a commit)
**Status:** FIXED+MERGED — fix `1d2d383`, merge `3346c3b` (`implement-envelope-emit-discipline/01`, gates 1703/1703, two-axis review clean after three fold-ins)

## What happened

Dispatches 7-10 each completed grounding (library surfaces confirmed, todos closed) and then emitted an honest no-changes envelope instead of writing the failing test — quoting the prompt's own rule as the justification ("the honest envelope for this dispatch is a T12: ... no commit_sha can be honestly returned"). Step counts fell 18 → 23 → 17 → 16; the loop always ended at the same boundary.

## Root shape

`## Envelope rules` said `scope_change: true` "is set when an honest no-changes answer is required" without defining the term. The model read "no changes" as "nothing changed in this dispatch" rather than the intended "no change is needed" (goal already covered by existing code, or a reproducible in-dispatch blocker).

## Fix

The bullet now defines the term and links grounding to the Per-call continuation: completing grounding or exploration does not make a dispatch a no-changes condition — when the plan calls for new code and nothing blocks the write, continue the Per-call directive in the same run. Review fold-ins added the binding-refresh carve-out, the divergence-category link, and softened the failing-test phrasing to "the plan's failing test when the plan calls for one".

Three-assert source pin in `tests/agent-frontmatter-audit.test.ts`.
