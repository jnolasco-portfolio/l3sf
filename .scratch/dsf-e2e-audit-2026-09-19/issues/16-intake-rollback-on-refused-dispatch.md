# 16: Roll back the staged ticket when intake's dispatch refuses

When the Triage dispatch refused (e.g. provider `RATE_LIMITED`), `dsf intake`
left the staged `needs-triage` ticket behind. Re-intaking the same NN then
failed with `INTAKE_WRITE_FAILED — ticket '<NN>' already exists`, so the driver
retry mechanism couldn't recover.

**Found during E2E on 2026-09-20** (Phase B, intake 01: triage rate-limited,
then `INTAKE_WRITE_FAILED — ticket '01' already exists in feature
'todo-app'`). Bug report:
`.scratch/dsf-e2e-audit-2026-09-19/bug-reports/16-intake-refused-dispatch-orphan.md`.

**What to build:**

1. In `lib/engine/verbs/intake.ts`, best-effort unlink `mirrorPath` on both the
   post-stage runtime refusal (`outcome.kind === "refusal"`) and the Triage
   dispatch refusal (`dispatchOutcome.kind === "refused"`) so intake is
   all-or-nothing and a retry of the same NN starts clean.
2. Update `tests/engine/verbs/intake.test.ts`: the existing rejected-dispatch
   test now asserts the staged ticket is removed, and a re-intake of the same
   body reaches the dispatch stage again (returns `INTAKE_DISPATCH_REFUSED`
   from the same replay envelope) instead of `INTAKE_WRITE_FAILED`.

**Blocked by:** None.

**Status:** done

- [x] Refused dispatch rolls back the staged ticket.
- [x] Refused post-stage runtime rolls back too.
- [x] Regression test updated + added (retry reaches dispatch again).
- [x] Bug report referenced from PR description.