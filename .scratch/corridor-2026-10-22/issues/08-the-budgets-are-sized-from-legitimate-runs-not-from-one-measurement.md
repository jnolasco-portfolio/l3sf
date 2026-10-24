# The budgets are sized from legitimate runs, not from one measurement

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/14` — all wall-clock budgets are sized from the longest legitimate run across multiple corridor sweeps, not a single measurement.


**Source:** the qa corridor run of 2026-10-22 (`/tmp/qa-todo-app`, feature `todo-app`, tickets 03 and 04)

**Blocked by:** None

**What to build:** Every role's wall-clock budget is twice the longest legitimate run observed for that role, and the rule is stated where the table is.

**Live evidence (2026-10-22):** two legitimate runs were stopped by their budgets while they were making progress.

| Role | Ticket | Steps | Wall | Budget at the time | Stopped by |
|---|---|---|---|---|---|
| implement | 03 (b) | 40 | 613 s | 600 s | the budget |
| review | 04 | 14 | 357 s | 300 s | the budget |

The review run's last step said: *"No repo standards docs or ADRs exist in this QA repo. I have everything needed to..."* — it was one step from its verdict.

**Root shape:** the budgets were sized from the FR-3 measurement (a 24-step implement run at 283-314 s) and from a 2026-10-20 sweep table. Both are measurements of ONE ticket. A legitimate run's cost scales with the ticket, and a 300 s review budget does not admit a five-file diff.

**Acceptance criteria:**

1. Every budget is at least twice the longest legitimate observation for its role. The observations are the corridor run of 2026-10-22, the first that measured legitimate runs of a FULL ticket.
2. The rule is stated where the table is, and it says what the budget is sized AGAINST.
3. The table says what the budget is FOR: it is a backstop that must not fire on legitimate work. The anti-thrash detectors are what stop a thrash, at step 3 to step 8, with a diagnosis.
4. A test asserts the rule against the table, so the table and the rule cannot drift apart.
5. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **The margin is thin because the sample is two tickets.** The implement budget is 1,300 s against a longest legitimate observation of 613 s. A third ticket with a bigger diff moves the number again, and the rule is what survives the move.
- **The budgets are long.** An implement dispatch may now run for 21 minutes. A pathological run that the detectors miss costs that. The detectors are the discriminators, and the no-progress detector (the plan's third predicate) is still not implemented.
- **A verify observation from 2026-10-20 (676 s) is counted at its full value** even though nothing establishes whether that run was legitimate, because counting it costs a larger budget and not counting it risks refusing real work.
