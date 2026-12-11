# The implement budget must not fire on a 75-step run

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/14` — the implement wall-clock budget was increased to handle 75-step runs without firing.


**Source:** the corridor run of 2026-10-22, run 4 (ticket 01, static assets, 75 steps / 854 s)

**Blocked by:** None

**What to build:** Raise `ROLE_TIME_BUDGET_MS.implement` from 1,300 s to 1,800 s and record the observation that moved it.

**Live evidence (2026-10-22):** run 4's implement dispatch landed the ticket from a fresh tree in 854 s across 75 steps — the longest legitimate implement run measured, and a full implementation rather than a re-dispatch finishing an already-written tree. The program's standing rule is that every budget sits at least twice the longest legitimate observation for its role. At 1,300 s the budget is 1.5x that observation: the next legitimate run of the same shape is one bug-fix detour away from a refusal that throws the whole dispatch away. The rule has already caught five such defects (`/04`, `/07`, `/08`, `/10`, `/11`), and every one cost a dispatch.

**Why 1,800 s and not more.** 1,800 s is 2.1x the measured run. A larger number is defensible against the 200-step ceiling — 75 steps ran at 11.4 s/step, so a legitimate 200-step run would reach ~2,280 s — but the budget's job is the backstop the anti-thrash detectors leave over, and a thrash run that dodges all four detectors should not be given another 600 s to burn. The detectors stop a storm at step 3 to step 8; the budget catches what they miss.

**Acceptance criteria:**

1. `ROLE_TIME_BUDGET_MS.implement` is 1_800_000 (1,800 s).
2. The comment block that justifies the table records the 854 s / 75-step observation, and the "twice the longest legitimate observation" line reads 1,800 s against 854 s.
3. The thrash-range sentence stays true: the measured thrash band (991-1,315 s) is still inside the budget, and the comment still says the detectors are the thrash bound.
4. `L3SF_TOOL_LOOP_BUDGET_MS_IMPLEMENT` still overrides the table, and the parse rules for that override are unchanged.
5. `TOOL_IDLE_TIMEOUT_MS` (120 s) is still below the smallest role budget.
6. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **The verify budget has the same shape and no new measurement.** It is 1,400 s against a 186 s legitimate observation because a 676 s 2026-10-20 run of unknown legitimacy is counted at its full value. Run 4's verify took 160 s; nothing here says 1,400 s is wrong, and nothing says it is right.
- **The step ceiling is still 200 and now further from the limiter.** A 200-step legitimate run would hit the time budget first (~2,280 s), so the ceiling will not fire on legitimate work. That is the intended order.
