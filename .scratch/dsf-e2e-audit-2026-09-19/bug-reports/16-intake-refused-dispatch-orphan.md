# Bug report: refused triage dispatch leaves a stale ticket that blocks re-intake

## Summary

`dsf intake` stages the ticket at `.scratch/<feature>/issues/<NN>-<slug>.md`,
then dispatches the Triage worker. If that dispatch refuses (e.g. provider
rate-limited: `RATE_LIMITED`), the verb exits 1 with `INTAKE_DISPATCH_REFUSED`
BUT leaves the staged `needs-triage` ticket behind. A retry of the same intake
then refuses with `INTAKE_WRITE_FAILED — ticket '01' already exists in feature
'todo-app'`, permanently blocking the NN unless a human manually deletes the
orphan.

Observed in the 2026-09-20 E2E (Phase B, intake 01): first attempt triage was
rate-limited, second attempt failed with `INTAKE_WRITE_FAILED` because the
first attempt's ticket was never rolled back.

## Steps to reproduce

1. `dsf intake --feature=X --identity=<body>` where the triage worker is
   rate-limited (returns `INTAKE_DISPATCH_REFUSED`).
2. Re-run the same intake.
3. Expect: the intake proceeds again (all-or-nothing retry).
4. Actual: `INTAKE_WRITE_FAILED — ticket '<NN>' already exists in feature 'X'`.

## Expected behavior

Intake is all-or-nothing: a refused post-stage runtime or Triage dispatch
removes the mirror ticket this intake exclusively created, so a retry starts
clean. The refusal already tells the caller why; it should never leave an
orphan that blocks the same NN.

## Observed behavior

The staged ticket stays at `Status: needs-triage` with a `rejection` audit
event; re-intake of the same NN is blocked with `INTAKE_WRITE_FAILED`.

## Root cause

`lib/engine/verbs/intake.ts` returns `INTAKE_DISPATCH_REFUSED` /
`INTAKE_REFUSED` without unlinking `mirrorPath` (written exclusively via
`writeTicketContentExclusive`).

## Suggested fix

After a refused runtime (`outcome.kind === "refusal"`) or refused dispatch
(`dispatchOutcome.kind === "refused"`), best-effort unlink `mirrorPath` so a
follow-up intake of the same NN can re-stage. Safe under concurrency: the file
was exclusively created by this process.

## Source location

- `lib/engine/verbs/intake.ts` — refusal paths (post-stage runtime and Triage
  dispatch)
- `tests/engine/verbs/intake.test.ts` — `intake: a rejected triage dispatch
  rolls back the staged ticket and exits 1 with INTAKE_DISPATCH_REFUSED`