# A thrash refusal names the tool, not the call that failed

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/21` — the thrash refusal now names the failing tool, not the call index, so the model can act on it.


**Source:** run C's verify dispatch (`.scratch/qa-corridor-2026-10-22/run6/05-review-verify-done.log`, `06-verify-retry.log`)

**Blocked by:** None

**What to build:** When a tool call fails, the tool-loop trace prints the tool name, a bounded summary of its arguments, and the error message. Successful calls stay silent beyond what the trace already reports.

**The observation.** Verify was refused twice on run C's ticket, both times over `run_command`:

- attempt 1: "the role called `run_command` 8 times in a row without anything in between";
- attempt 2: "a tool failed in 3 consecutive steps (the first was `run_command`)".

The trace shows the failing steps as `tools=run_command ... tool_results:0` with `tools=0ms`, so the tool threw before running. It does not show which command, and the refusal does not either. The operator can see that a tool failed three times and cannot see why, so the next move is a blind re-run instead of a fix. Run C is stuck at `ready-for-verify` on exactly this.

**Acceptance criteria:**

1. `lib/engine/langgraph/tool-failures.ts` exports `toolFailuresOf(content)` returning `{ toolName, argsSummary, errorMessage }` for every `tool-error` part in a step's content, and `formatToolFailure(failure)` for one trace line.
2. Arguments are JSON-encoded and truncated at 200 characters; the error message is truncated at 400. Both truncations say how many characters were dropped, so a clipped message is never mistaken for a short one.
3. An `Error` instance reports its `message`, not `[object Object]`; a thrown non-Error reports its string form; a missing error says so.
4. `lib/engine/langgraph/typed-tool-loop.ts` prints one line per failed call under the step's trace line, and the loop-end line carries the run's failure count. Nothing prints when `L3SF_TRACE_TOOL_LOOP` is unset.
5. Unit tests cover: no failures, one failure, several, argument truncation, error-message truncation, `Error` vs non-Error throws, and the formatted line.
6. Gates green: `npx tsc --noEmit` zero errors; `npm test` zero failures.

**Out of scope:** changing any tool's contract, and changing the anti-thrash guards. This ticket makes the next refusal diagnosable; it does not decide whether the guard or the tool is wrong.
