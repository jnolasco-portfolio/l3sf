# Bug report: CI classification routes environment-class failures to T14 (retry) instead of T16 (human-decision)

## Summary

When a CI step's stdout/stderr shows an environment-class error (missing
node_modules, missing `@types/X`, missing tool on PATH, MODULE_NOT_FOUND,
etc.), the current `classifyCiSteps` falls through to the failing step's
nominal `kind` (e.g. `static-analysis` for `npx tsc`). That routes T14 —
the ticket goes back to Implement — but the Implement Sub-agent cannot
fix a missing dependency because the DSF gate blocks `npm install` (and
node_modules is owned by the harness, not the worker). The ticket loops.

The run17 implement stderr contained exactly this: "Typecheck (npx tsc
--noEmit) cannot be verified locally because node_modules is not
installed; the DSF gate blocks npm install commands." When CI runs that
typecheck at T13, it will get `error TS2307: Cannot find module 'express'`
on every line — a successful spawn (exit 2, not 127), with the
environment-class error pattern in stderr. Today, this routes to
`firstFailing.kind = "static-analysis"` → T14 (retry). The ticket is
unrecoverable until a human fixes the environment.

The classifier already routes T16 for `exit_code === null` (unspawnable)
and `exit_code === 127` (command not found). Those two cases are
necessary but not sufficient — the canonical CI environment failure is a
spawnable command that returns TS2307 / MODULE_NOT_FOUND.

## Expected behavior

`classifyCiSteps` recognizes a small set of well-known environment-class
error patterns in stderr+stdout and routes them to `infrastructure` (T16)
regardless of the step's nominal `kind`. The patterns:

- `error TS2307: Cannot find module 'X'` — TS module resolution failure
- `error TS2688: Cannot find type definition file for 'X'` — `@types`
  missing
- `Cannot find name 'process' | 'Buffer' | ...` — `@types/node` missing
- `MODULE_NOT_FOUND` or `Cannot find module 'X'` — Node.js runtime
- `Cannot find package 'X'` — npm resolution failure
- `node_modules/<bin>: not found` — binary missing

Real product errors (e.g. `error TS2322: Type 'string' is not
assignable to type 'number'`) must still route T14 via
`firstFailing.kind` — the override only fires on the specific env-class
patterns.

## Fix

`lib/ci-classification.ts`:

- Add an `ENV_CLASS_PATTERNS` table of regex + reason strings.
- Add `envClassFromStepOutput(stderr, stdout)` helper.
- In `classifyCiSteps`, before the `firstFailing.kind` fallback, scan
  the first failing step's stderr+stdout for env-class patterns. If
  matched, return `infrastructure` (T16) with the pattern's reason.

Tests in `tests/ci-classification.test.ts`:

- TS2307 (static-analysis kind) → infrastructure.
- TS2688 (static-analysis kind) → infrastructure.
- MODULE_NOT_FOUND / Cannot find module (test kind) → infrastructure.
- Match found in stdout, not stderr, still fires.
- Real code errors (TS2322, etc.) — still route to firstFailing.kind.
- Env-class override routes to T16 (verified via `ciFailureTransition`).

## Source location

- `lib/ci-classification.ts` — `ENV_CLASS_PATTERNS`,
  `envClassFromStepOutput`, classifier override.
- `tests/ci-classification.test.ts` — 6 new regression tests.

## Related

- Ticket 25 — generalized discipline rules; this fix is the engine-side
  counterpart (the prompt tells workers to classify correctly, but the
  engine must catch the case when they don't).
