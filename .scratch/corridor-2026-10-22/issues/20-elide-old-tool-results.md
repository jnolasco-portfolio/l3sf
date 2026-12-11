# Elide old tool results so the conversation stops re-sending everything

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/20` — old tool results are elided from the context window, cutting mean input tokens per step by 34%.


**Source:** run 6's implement dispatch (`.scratch/qa-corridor-2026-10-22/run6/02-implement.log`), measured by ticket `corridor-2026-10-22/19`.

**Blocked by:** None

**What to build:** Compaction in the typed tool loop: before each step, replace the output of tool results older than the retained working set with a short marker, keeping the tool name, the size and the fact that the result can be re-read.

**The measurement.** Run 6's implement dispatch cost **1,554,712 input tokens over 53 steps** (mean 29,334), growing 11,121 → 40,294 (+560/step). Ticket 19's accounting attributes the 87,609 characters the run added:

| part | chars | share |
|---|---|---|
| tool results | 64,464 | 73.6% |
| tool-call arguments | 18,091 | 20.7% |
| assistant text | 5,054 | 5.8% |

`read_file` alone is 50,851 characters — 79% of all tool results. The model re-reads every one of those results on every subsequent step, which is why the prompt ends 3.6× larger than it started.

**Policy:**

- Retain tool results from the newest steps until a character budget is reached; keep the newest four tool-result messages verbatim regardless.
- Budget **24,000 characters**: at least twice the longest legitimate observation for this role (a 10 KB source file read), per the sizing rule.
- Elide by replacing the result's `output` with a text marker naming the tool, the character count, and that re-running the same call restores it. `toolCallId` and `toolName` stay, so the call/result pairing is untouched.
- `L3SF_CONTEXT_BUDGET_CHARS` overrides the budget; `0` disables compaction (the A/B switch).
- Tool-call arguments stay verbatim. They are 20.7% of the growth and eliding them would remove the record of what was written.

**Acceptance criteria:**

1. `lib/engine/langgraph/context-compaction.ts` exports `compactToolResults(messages, options)` returning `{ messages, elidedChars, elidedResults }`. Pure: the input array and its messages are not mutated.
2. Under the budget, the message array comes back with zero elisions and the same message objects.
3. Beyond the budget, the oldest tool results are elided first; the newest `keepRecentSteps` tool-result messages are never elided.
4. An elided part keeps `type`, `toolCallId` and `toolName`, and its `output` is `{ type: "text", value }` naming the tool, the original character count, and how to restore it.
5. `lib/engine/langgraph/typed-tool-loop.ts` applies the policy through `prepareStep` and returns the compacted messages only when something was elided; the trace (`L3SF_TRACE_TOOL_LOOP=1`) prints `ctx_elided=<chars>` on each step.
6. Unit tests cover: no-op under budget, oldest-first elision, recent-set protection, marker content, non-mutation, JSON output measured by payload, and the env override including `0` disabling.
7. Gates green: `npx tsc --noEmit` zero errors; `npm test` zero failures.
