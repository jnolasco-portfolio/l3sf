# write_todo loop guard must count consecutive planning calls, not cumulative ones

**Status:** done

**What to build:** change `isWriteTodoLoopExhausted` in `lib/engine/langgraph/typed-tool-loop.ts` to count **consecutive planning steps** — a step whose tool calls are all `write_todo` is one planning round, and a step carrying any other tool call (read, test run, write) breaks the run. The unit is the step, not the call: one generation can carry several parallel `write_todo` calls (the Implement prompt records one grounding item per external dependency, and Resolved Libraries is capped at 5), and both the cumulative count and a call-level run count kill that dispatch. Update the directive strings and the `WRITE_TODO_LOOP_LIMIT` comment to state the planning-step rule, and correct the operator-facing budget message. Add regression tests in `tests/engine/langgraph/typed-tool-loop.test.ts`, including the live failure trace replayed step for step.

**Live evidence (sweep qa-e2e-quick-2026-10-19-rerun, ticket 03 implement dispatch, 2026-10-20):** the Implement agent's Library grounding (one `write_todo` item per external dependency, per the role prompt) plus its work items crossed the cumulative bound of 4 at step 12, and the dispatch died with `TOOL_LOOP_BUDGET_EXHAUSTED — tool-loop write_todo budget exhausted (more than 4 write_todo calls); no implement envelope produced (steps=12 commit_calls=0)`. The planning was interleaved with real work (reads, `run_tests`, `inspect_git_diff`), not a planning-only spiral.

**The guard's own stated intent (constant comment, lines 103-117):** "The bound is permissive (4) so the normal refine flow — write_todo interleaved with read/glob/write — proceeds untouched; only a sustained run of pure planning calls trips it", and the empirical basis recorded there is "≥ 5 **consecutive** write_todo calls exhaust the planning budget". The implementation counts the cumulative total (`count += 1` per call, no reset), so the code contradicts the intent it documents — and the handoff already carried the note "write_todo_loop budget (4) tuned for refine can trip legitimate implement planning".

**Acceptance criteria:**
1. `isWriteTodoLoopExhausted` counts consecutive planning steps: a run of more than `WRITE_TODO_LOOP_LIMIT` consecutive pure-planning steps trips it; a step with any non-`write_todo` call breaks the run; parallel `write_todo` calls inside one step count as one planning step. The existing pin (5 consecutive pure-planning steps → `true`) stays green.
2. New regression tests: the live failure trace replayed step for step (two consecutive planning steps) → `false`; five parallel `write_todo` calls in one step → `false`; runs of exactly the limit broken by mixed steps → `false`; 5 consecutive pure-planning steps → `true`.
3. The two directive strings, the `WRITE_TODO_LOOP_LIMIT` comment, the parse-phase comment, and the operator-facing budget message say "consecutive planning steps" — no stale "cumulative" wording left at the site (including the test file header).
4. `WRITE_TODO_LOOP_LIMIT` stays 4 (no ceiling raise); `STEP_CEILING` untouched.
5. Gates green: `npx tsc --noEmit` → 0 errors; `npm test` → 0 fail.

**Constraint:** heavy-scope site (`lib/engine/langgraph/`) — upstream implement flow (this ticket, per-ticket branch off `main`, two-axis review, ticket-cited commit). Keep the change inside the counting helper, the two directive strings, and the constant's comment.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `cd93887` (fix(engine): write_todo guard counts consecutive planning steps, not cumulative calls (write-todo-loop-consecutive-counting/01)). The acceptance criteria were verified against the current tree.
