# The planning bound sat on the legitimate ceiling

**Status:** done

## Outcome

Fixed in `corridor-2026-10-22/11` — the planning bound was raised so a legitimate multi-step plan is no longer截 by a ceiling set on a short-run measurement.


**Source:** the corridor run of 2026-10-22, ticket 01 (static assets), implement and review dispatches

**Blocked by:** None

**What to build:** The `write_todo` consecutive-planning bound must be sized by the same rule as every other budget in this program — at least twice the longest legitimate observation for its role — so a legitimate grounded role cannot be killed by it.

**Live evidence (2026-10-22):**

- The implement dispatch was refused at `WRITE_TODO_LOOP_LIMIT = 4` with **five** consecutive planning steps and a nearly complete envelope in hand (`corridor/11-ticket01-t11.log`: "write_todo budget exhausted (more than 4 consecutive planning steps) ... steps=16 commit_calls=0", raw output excerpt shows the envelope already written).
- The review dispatch on the same ticket used **four** consecutive planning steps while grounding one item per library (`corridor/15-ticket01-t18.log`, steps 5-8) — one step short of the kill.

So the legitimate ceiling is 4 and the bound was 4. A budget the legitimate path reaches is a budget that fires on real work.

**Root shape:** the bound came from one observation in a bug report ("≥ 5 consecutive planning steps exhaust the planning budget under `L3SF_OPENAI_MAX_OUTPUT_TOKENS=8192`"), not from a measurement of legitimate work. This is the same failure this program has now fixed three times for the wall-clock budgets (`corridor-2026-10-22/04`, `/07`, `/08`): a guard sized from one measurement fires on real work.

**Acceptance criteria:**

1. `WRITE_TODO_LOOP_LIMIT` is 8 — twice the longest legitimate observation (4), which the corridor run measured on a review role grounding one item per library.
2. The constant's comment states the measurement it is sized from, and why the original 4 was wrong.
3. The predicate still fires on the step AFTER the bound (count > N), and the test asserts that the bound itself does not fire, so a legitimate run may reach it.
4. The pin test asserts the sizing rule, not just the number.
5. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **One measurement, doubled.** The 4 comes from a single review dispatch. The rule (2× the longest legitimate observation) is the program's standing answer to this problem, but it inherits whatever that one run did not exercise.
- **The role prompt still suggests "≤ 2 in a row" to the model.** That hint is enforced at the model and is what keeps normal runs far below the bound; it is unchanged.
