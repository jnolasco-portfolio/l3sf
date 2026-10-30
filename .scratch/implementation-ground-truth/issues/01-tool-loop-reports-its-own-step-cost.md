# The tool loop reports its own step cost

**Status:** done

**Source:** `/home/jnolasco/.opencode/plan/implementation-workflow-stability.md` (durable plan, Phase 1)

**Blocked by:** None

**What to build:** With `DSF_TRACE_TOOL_LOOP=1`, each traced step reports how long it took, how long the run has taken so far, how much of the step was the model thinking and how much was a tool running, and how many tokens the step consumed. The trace is the only window into a dispatch's cost, and today it reports step numbers and tool names and nothing else.

**Live evidence (2026-10-20, the sweep `qa-e2e-quick-2026-10-20-ling`):** the trace lines in `logs/r3-t05-t11c.log` read

```
[typed-tool-loop] step 38 finish=tool-calls tools=create_commit text="Now let me create the commit with explicit paths …"
```

Thirty-nine steps, no durations. The run took 496 seconds, and the per-step cost is not recoverable from the trace: an early step and a late step look identical in the log, so the 20 of 39 steps that were mechanical thrash (patch-context failures, shell-quoting workarounds, git staging) are indistinguishable from the steps that did the work.

The wall clock is the budget that matters on a local model, and the per-step cost is not flat: every step re-prefills the whole conversation, and the model's own output — which on this route runs with `--reasoning on --reasoning-budget 8192` — dominates the step. A step count is therefore a poor proxy for cost, and without the durations nobody can size a wall-clock budget or tell a slow model from a wasteful one.

**Root shape:** the `onStepEnd` hook in `lib/engine/langgraph/typed-tool-loop.ts` logs the step number, the finish reason, the tool names, and a text preview. The AI SDK's step result carries a `performance` object with `stepTimeMs`, `responseTimeMs`, `toolExecutionMs` (per tool call), and token throughput; the hook never reads it.

**Acceptance criteria:**

1. The trace line reports the step's total duration, the run's cumulative duration, the model time, the tool time, and the step's input and output token counts.
2. The model time and the tool time come from the SDK's own decomposition (`performance.responseTimeMs` and the sum of `performance.toolExecutionMs`), not from a second measurement.
3. A step with no tool calls reports zero tool time rather than a missing field.
4. The trace format stays on one line per step. The drive verb's refusal parser reads the first stderr line, so no extra line may precede it.
5. The instrumentation is behind the existing `DSF_TRACE_TOOL_LOOP=1` flag. A dispatch without the flag writes no timing output.
6. The timing fields are additive: the existing step number, finish reason, tool names, and text preview remain.
7. A test asserts the trace line's shape: the fields the ticket names are present, and the cumulative figure advances by the step's duration.
8. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The trace reports the tool phase's steps only. The parse phase, which emits the final envelope, is a separate generation and is not timed by this hook.
- The token counts are the step's own, not the run's cumulative total. A run's total input tokens grow with the conversation, so the per-step input count is the informative figure.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `017e3bf` (fix(engine): the tool loop reports its own step cost (implementation-ground-truth/01)). The acceptance criteria were verified against the current tree.
