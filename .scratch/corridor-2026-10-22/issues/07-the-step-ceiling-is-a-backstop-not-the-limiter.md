# The step ceiling is a backstop, not the limiter

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/11` — the step ceiling was raised from 40 to 60 so it no longer截 legitimate runs before they finish.


**Source:** the qa corridor run of 2026-10-22 (`/tmp/qa-todo-app`, feature `todo-app`, tickets 03 and 04)

**Blocked by:** None

**What to build:** The tool phase's step ceiling stops a run that is making progress. The per-role wall-clock budget is the limiter, and the anti-thrash detectors are what tell a thrashing run from a working one.

**Live evidence (2026-10-22):** two legitimate implement runs were stopped by the 40-step ceiling while they were working.

| Ticket | Steps | Wall | Budget | Stopped by |
|---|---|---|---|---|
| 03, attempt (b) | 40 | 613 s | 600 s (before the resize) | the budget, and the ceiling together |
| 04, attempt (a) | 40 | 554 s | 900 s | **the ceiling alone** — the budget had 346 s left |

Ticket 04's attempt was a red-green cycle that ended in an honest state-3 incomplete dispatch:

> "State 3 incomplete dispatch: code authored, suite failing, no commit. Not a scope divergence (state 2) and not a landed commit (state 1). ... POST /api/todos returns 500 ... One assertion (malformed .todo.json) over-matches the SyntaxError message substring 'at position 0' with the /at .*/ stack-leak check. Fix the POST handler and tighten that assertion, then re-dispatch to finish and commit."

It had a specific diagnosis and a specific remedy, and it was stopped for having taken 40 steps.

**Root shape:** the plan has said for a while that the ceiling is a backstop and the per-role wall-clock budget is the limiter (`implementation-workflow-stability.md` T11: "The step ceiling becomes a backstop at 200 rather than the primary limiter"). The ceiling was never raised. At 40 it bound on legitimate work, and the budget — the thing that was supposed to be the limiter — had 346 s of headroom and was never consulted.

**Acceptance criteria:**

1. The step ceiling is 200, and it is documented as a backstop with the measurement that justifies the number.
2. The per-role wall-clock budget remains the limiter. A run that is making progress and is inside its budget is not stopped.
3. The comment says what the ceiling is FOR, so the next person to raise or lower it knows which one it is.
4. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **A thrashing run that the detectors miss now runs longer.** At 200 steps and a 900 s budget, the budget binds first — at roughly 60 steps on the observed route — so the cost is the budget's 15 minutes, not 200 steps. The detectors are what make that acceptable, and the no-progress detector (the plan's third predicate) is still not implemented.
- **The ceiling is global, not per role.** A triage dispatch that ran 200 steps would be stopped at the same place an implement dispatch is. The per-role budget is what separates them.
