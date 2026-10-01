# Bug 06 — `tests/engine/seams/github-tracker-t10.test.ts` accesses `.reason`/`.auditEvent` on `never`

## Severity
Typecheck error. Test-only.

## Symptoms
- `tests/engine/seams/github-tracker-t10.test.ts(413,46): error TS2339: Property 'reason' does not exist on type 'never'.`
- Same at column 92: `Property 'auditEvent' does not exist on type 'never'.`

## Root cause
The discriminated union narrows the response to `never` because no variant
matches. The test was written against a response shape that the production
code does not produce.

## Fix direction
Update the test to assert the actual current response shape, or fix the
production code to return the shape the test expects (preferred — tests
document intended behavior).

## Acceptance criteria
1. `npm run typecheck` no longer reports
   `tests/engine/seams/github-tracker-t10.test.ts(413,...)`.
2. The test's assertion still describes a meaningful behavior.
