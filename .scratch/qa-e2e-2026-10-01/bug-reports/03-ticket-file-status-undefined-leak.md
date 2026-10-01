# Bug 03 — `lib/ticket-file.ts` leaks `string | undefined` into `string | null` slot

## Severity
Typecheck error. Doesn't break the runtime (JS allows it), but indicates a
real bug in frontmatter parsing: the `status` field can resolve to `undefined`
when the parser reads a key it didn't expect.

## Symptoms
- `npm run typecheck` reports:
  - `lib/ticket-file.ts(153,5): error TS2322: Type 'string | null | undefined' is not assignable to type 'string | null'.`
  - Same error at line 154.
- Both at lines 153–154.

## Root cause
The frontmatter parser returns `string | null | undefined` for the field
(likely `Acceptance Criteria` or similar), but the surrounding type expects
`string | null`. The `undefined` branch is not normalized.

## Why it matters
- Real frontmatter without the field should map to `null`, not `undefined`.
  Downstream callers using `=== null` checks will miss the `undefined` case.
- Indicates the parser and consumer are out of sync.

## Fix direction
Normalize the parser to coerce `undefined` to `null` for all string fields,
or update the consumer's type to accept `undefined`.

## Acceptance criteria
1. `npm run typecheck` no longer reports `lib/ticket-file.ts(153,5)` or `(154,5)`.
2. The frontmatter parser returns `string | null` consistently (or the consumer
   type is widened and documented).
