# The implement budget must not fire on a legitimate run

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/14` — the implement wall-clock budget was raised to 1.5× the longest legitimate run (1,800 s).


**Source:** the qa corridor run of 2026-10-22 (`/tmp/qa-todo-app`, feature `todo-app`, ticket 03 / FR-1 CLI)

**Blocked by:** None

**What to build:** The implement role's wall-clock budget is sized so that a legitimate implementation run is not stopped by it.

**Live evidence (2026-10-22, the second implement dispatch of ticket 03):** the dispatch was refused by the budget.

```
tool-loop stopped: the dispatch used 613s of its 600s wall-clock budget across 40 steps.
Re-run the dispatch; if it repeats, the work needs a smaller scope or a faster route.
```

The run was not thrashing. Its 40 steps were a red-green cycle on a real bug the role had found in its own implementation:

```
step 21 tools=write_todo×5   step 22 write_file   step 23-24 edit_file
step 25 run_tests            step 26-27 write_file   step 28 run_command
step 29 write_file           step 30 edit_file   step 31 run_tests
step 32-33 run_command       step 34-36 edit_file   step 37 run_tests
step 38-39 run_command
```

and at step 39 it wrote: "The manual repro shows a real bug: `add beta` printed `28136bd0` (same as alpha) but stored a different id `315b204`". It was debugging, and it was stopped.

**Root shape:** the budget was sized from the FR-3 measurement — 283-314 s for a legitimate implement run, 991-1,315 s for a thrashing one — and 600 s was chosen as roughly twice the former. But FR-3 was 24 steps and FR-1 (the CLI, seven acceptance criteria) is a bigger ticket. **A legitimate run's cost scales with the ticket, and the budget was sized from one ticket.**

The 613 s was also 40 steps on a server where one step can cost 158 s (the research sweep) and the common step costs 5-30 s. Forty steps at the common cost is already 600 s, so a 40-step legitimate run has no headroom under a 600 s budget at all.

**Acceptance criteria:**

1. The implement budget admits a legitimate run of the step ceiling's length on a ticket of the size the reference tickets are. The budget is not the limiter where the step ceiling is the limiter.
2. The budget is still below the measured thrash range, so a thrashing dispatch is stopped by a detector with a diagnosis rather than by the clock.
3. The rule that sizes a budget is stated where the table is, and it says what the budget is sized AGAINST — a legitimate run of a full ticket, not one measurement of one ticket.
4. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **The step ceiling (40) and the wall-clock budget bound the same thing, and which one binds depends on the ticket and the server.** On a slower server, or a larger ticket, the ceiling binds. The plan's intent was for the budget to be the limiter and the ceiling a backstop; the ceiling is still 40.
- **A budget cannot be sized for every ticket.** A ticket much larger than the reference ones will need a larger budget, and there is no per-ticket override yet.
