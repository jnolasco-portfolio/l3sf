# A role's tool command can hang for longer than the dispatch's whole budget

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/10` — the dispatch idle timeout is per-command, not per-dispatch; a long-running test no longer kills the whole dispatch.


**Source:** the corridor run of 2026-10-22, ticket 01 (static assets), implement dispatch

**Blocked by:** None

**What to build:** A role's tool command (`run_command`, `run_tests`, `run_typecheck`) must not be allowed to outlive the role's wall-clock budget, and when it is stopped the role must be told what was stopped and why.

**Live evidence (2026-10-22, corridor log `12-ticket01-t11b.log`):**

> `step 20 finish=tool-calls tools=run_command t=1803404ms cum=2271154ms` — then:
> `tool-loop stopped: the dispatch used 2271s of its 1300s wall-clock budget across 21 steps. Re-run the dispatch; if it repeats, the work needs a smaller scope or a faster route.`

One tool call, silent, **1,803 s**. The role's budget is 1,300 s, so a single call consumed 138% of it and the dispatch was over before the watchdog fired. The refusal's diagnosis — "the work needs a smaller scope or a faster route" — was wrong: the work was fine, the command hung (a test file left an Express server listening, so `node --test` never exited).

**Root shape:** the workspace seam ran every command through `spawn.run` with no explicit idle timeout, so it inherited `DEFAULT_IDLE_TIMEOUT_MS = 1_800_000` — the AGENT idle timeout, sized for a model that may legitimately be silent for minutes while it thinks. A tool command has the opposite shape: silence for two minutes means hung. The two were the same number, and the tool's was larger than the budget meant to bound it.

**Acceptance criteria:**

1. `TOOL_IDLE_TIMEOUT_MS` exists and is used for every role tool command (`LocalWorkspace.run` passes it to the spawn helper).
2. It is smaller than the smallest role budget, and at most half of it, so one hung command cannot consume a whole dispatch or even half of one. A test asserts both inequalities against `ROLE_TIME_BUDGET_MS`.
3. It is 120 s: two minutes of silence is the hung-command line for a test run or a git call.
4. When a command is killed by the timeout, its result names the command, the silence in seconds, and the fact that a timeout — not an exit code — ended it, so the model can act on it instead of re-running it.
5. A command that finished is returned untouched (no stderr rewriting).
6. The agent spawn keeps the 1,800 s idle timeout: `DEFAULT_IDLE_TIMEOUT_MS` is unchanged.
7. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **The kill is on the direct child.** A command whose grandchildren outlive it can still hold the output pipe open past the SIGKILL grace; the seam's own timeout bounds the common cases (a hung test runner, a prompt on stdin), not a process that deliberately daemonizes.
- **The wall-clock budget's diagnosis is unchanged.** It still says "smaller scope or a faster route" when a single step dominated. The tool timeout makes that case rare rather than fixing the message.
