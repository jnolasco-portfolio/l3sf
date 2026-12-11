# The trace reports tokens but not where the context goes

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/19` — the trace now attributes per-step context growth to its source (system, user, tool result).


**Source:** run 5's implement dispatch (`.scratch/qa-corridor-2026-10-22/run5/02-implement.log`)

**Blocked by:** None

**What to build:** Per-step context accounting in the tool-loop trace: how many characters the step added as assistant text, tool-call arguments, and tool results, broken down by tool name — plus the same totals for the run at loop end.

**The measurement that motivates it.** Run 5's implement dispatch cost **801,133 input tokens over 32 steps** (mean 25,035), growing from 11,121 at step 0 to 33,272 at step 31 — about **715 tokens per step**, every step re-sending the whole conversation. Run 4 measured the same shape at 2,554,150 tokens over 75 steps. The trace reports `in=` per step, so the growth is visible, but not its source: a tool result, a `write_file` body, or the model's own text. The next lever (context compaction) cannot be designed from a total, and guessing which part dominates would pick the wrong thing to elide.

**Acceptance criteria:**

1. `lib/engine/langgraph/context-accounting.ts` exports `contextSizesOf(step)` returning the character count of the step's text, of every tool call's `input`, and of every tool result's `output`, plus a per-tool-name breakdown of the tool results.
2. `lib/engine/langgraph/typed-tool-loop.ts` prints the breakdown on each trace step (`L3SF_TRACE_TOOL_LOOP=1`) as `ctx=text:<n> tool_args:<n> tool_results:<n> top=<tool>:<n>,…` with at most three tools, and prints the run's totals plus the top three contributors on the loop-end line.
3. A step whose tool result is a large object is measured by its JSON payload, not by `[object Object]`.
4. Unit tests cover: text-only step, tool calls with inputs, tool results with object outputs, the per-tool breakdown, and the top-three formatting.
5. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **Characters are a proxy, not tokens.** The provider tokenizer is not exposed; a character count separates a 9 KB tool result from a 40-character text part, which is the decision this ticket has to support. Token counts stay the provider's `usage.inputTokens`.
- **The trace is opt-in.** It stays behind `L3SF_TRACE_TOOL_LOOP=1`; the accounting adds nothing to a normal dispatch.
