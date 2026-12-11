# 05: Report tool-loop budget exhaustion distinctly from envelope schema failure

**What to build:** `lib/engine/langgraph/typed-tool-loop.ts` stops at `stepCountIs(40)` and returns the last turn. When that turn is a mid-plan tool-call turn, the implement envelope parse fails and `l3sf dispatch` reports `DISPATCH_FAILED — No object generated: response did not match schema`, which names the parser, not the real cause. Emit a distinct refusal when the loop ended because the step ceiling fired, and include the step count and commit-call count (the numbers already computed for `[typed-tool-loop] loop ended: steps=… commit_calls=…`). See `.scratch/qa-e2e-2026-10-16-full-rerun/bug-reports/05-implement-budget-exhaustion-misreported.md`.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] When `stopWhen` fires on the step ceiling and no valid role envelope was produced, the refusal message names the budget limit and the step count.
- [x] The `loop ended: steps=… commit_calls=…` diagnostic is emitted on the normal path, or its numbers are embedded in the refusal message.
- [x] A loop that finishes under budget with a malformed envelope still reports the schema-parse message.
- [x] A regression test in `tests/` distinguishes the two cases and fails against the current behaviour.
- [x] `npx tsx --test tests/typed-tool-loop.test.ts` (or the file that owns this loop's tests) passes with 0 failures.

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
