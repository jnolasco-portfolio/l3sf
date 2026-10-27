# Bug report 09 — the write_todo planning budget counted cumulative calls, killing legitimate implement grounding

**Sweep:** `qa-e2e-quick-2026-10-20-ling` (ticket 03 implement dispatch), 2026-10-20
**Severity:** medium-high (dispatch died mid-grounding with `TOOL_LOOP_BUDGET_EXHAUSTED`)
**Status:** FIXED+MERGED — fix `cd93887`, merge `562a072` (`write-todo-loop-consecutive-counting/01`, gates 1704/1704, two-axis review clean after the unit was corrected)

## What happened

The implement agent's Library grounding (one `write_todo` item per external dependency, per the role prompt) crossed the guard's bound of 4 and the dispatch died at step 12: `TOOL_LOOP_BUDGET_EXHAUSTED — tool-loop write_todo budget exhausted (more than 4 write_todo calls)`. The planning was interleaved with real work (reads, `run_tests`, `inspect_git_diff`), not a planning-only spiral.

## Root shape

`isWriteTodoLoopExhausted` counted `write_todo` calls **cumulatively**, while the constant's own comment states the bound targets "a sustained run of pure planning calls" and its empirical basis is "≥ 5 **consecutive** write_todo calls". The implementation contradicted the intent it documented. The handoff already carried the note "write_todo_loop budget (4) tuned for refine can trip legitimate implement planning".

## Fix

The guard counts consecutive **planning steps** — a step whose tool calls are all `write_todo` is one planning round; any step carrying another tool call breaks the run. `WRITE_TODO_LOOP_LIMIT` stays 4, `STEP_CEILING` untouched. The first review pass caught that a call-level run count still tripped the live trace (replayed against the committed function) — the unit was corrected to steps, and the live trace, the 5-parallel-calls burst, and the mixed-step boundary are all pinned.
