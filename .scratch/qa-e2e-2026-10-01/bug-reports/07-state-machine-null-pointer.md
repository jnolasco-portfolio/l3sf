# Bug 07 — `tests/state-machine.test.ts(167,16)`: object is possibly null

## Severity
Typecheck error. Test-only.

## Symptoms
- `tests/state-machine.test.ts(167,16): error TS2531: Object is possibly 'null'.`

## Root cause
A test fixture or helper returns `null` in some code path and the test does
not guard against it.

## Fix direction
Guard the null at the call site, or make the helper return a non-null
default.

## Acceptance criteria
1. `npm run typecheck` no longer reports
   `tests/state-machine.test.ts(167,16)`.
2. The test's coverage is unchanged.
