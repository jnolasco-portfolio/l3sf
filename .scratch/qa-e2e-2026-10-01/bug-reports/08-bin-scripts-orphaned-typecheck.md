# Bug 08 — `bin/*.ts` scripts fail typecheck

## Severity
Typecheck error. CLI surface.

## Symptoms
- `npm run typecheck` reports errors in:
  - `bin/dsf-bug-report.ts`
  - `bin/dsf-cassette.ts`
  - `bin/dsf-coverage.ts`
  - `bin/dsf-snapshot.ts`

## Root cause
Unknown without reading each file. Likely shape drift in shared types
(`ParsedTicket`, audit event union, etc.) similar to bugs 03–07.

## Fix direction
Investigate per-file. Most likely fix: update each script to match the
current shared types.

## Acceptance criteria
1. `npm run typecheck` no longer reports any `bin/*.ts` errors.
2. Each script can be invoked without a TS load-time error.
