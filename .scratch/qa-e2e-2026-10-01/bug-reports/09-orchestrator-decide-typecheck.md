# Bug 09 — `lib/orchestrator-decide.ts` fails typecheck

## Severity
Typecheck error. Runtime-impacting.

## Symptoms
- `npm run typecheck` reports one or more errors in `lib/orchestrator-decide.ts`.

## Root cause
Unknown without reading the file. Likely shares a type drift root cause
with bugs 03, 04, 05.

## Fix direction
Read the file, identify the type drift, align with the canonical types.

## Acceptance criteria
1. `npm run typecheck` no longer reports `lib/orchestrator-decide.ts`.
2. Orchestrator decision path remains functionally equivalent.
