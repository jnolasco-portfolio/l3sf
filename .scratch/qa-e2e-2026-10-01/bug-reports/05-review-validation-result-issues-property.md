# Bug 05 — `tests/engine/langgraph/review.test.ts` accesses `.issues` on success-typed ValidationResult

## Severity
Typecheck error. Test-only.

## Symptoms
- `tests/engine/langgraph/review.test.ts(356,87): error TS2339: Property 'issues' does not exist on type 'ValidationResult<ReviewAnalysis>'. Property 'issues' does not exist on type '{ ok: true; result: ReviewAnalysis; }'.`

## Root cause
The test reads `.issues` on a `ValidationResult` without narrowing to the
`{ ok: false; issues }` variant. The success branch has no `issues` property.

## Fix direction
Narrow the type before accessing `.issues` (`if (!result.ok) ...`), or update
the `ValidationResult` shape to always include `issues: []` on success.

## Acceptance criteria
1. `npm run typecheck` no longer reports
   `tests/engine/langgraph/review.test.ts(356,87)`.
2. The test still asserts the expected behavior.
