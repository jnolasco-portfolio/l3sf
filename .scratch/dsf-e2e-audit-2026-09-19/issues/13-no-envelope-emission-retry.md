# 13: Retry no-envelope emissions; keep malformed/validation failures terminal

A Triage worker occasionally emits **no envelope at all** — a stray
`</agent_result>` with no opening tag (or prose with no `<agent_result>` block,
or no opencode text events). The Dispatch Primitive treats this as a terminal
`ENVELOPE_EXTRACTION_FAILED`, so one garbage model emission kills intake even
though the next attempt usually succeeds. Emissions that ARE present but
wrong-shaped (`ENVELOPE_MALFORMED_JSON`, `ENVELOPE_VALIDATION_FAILED`) stay
terminal — those are systematic bugs and retrying them would mask the defect
(cf. ticket 12).

**Found during E2E on 2026-09-20** (`/tmp/capstone-todo/e2e/dsf-e2e.sh` Phase B,
intake 02: `ENVELOPE_EXTRACTION_FAILED — found '</agent_result>' at offset 0 but
no matching '<agent_result>' opening tag before it`). Bug report:
`.scratch/dsf-e2e-audit-2026-09-19/bug-reports/13-no-envelope-emission-not-retried.md`.

**What to build:**

1. In `lib/engine/dispatch.ts`, extend `runAgent`'s retry predicate so an
   `ENVELOPE_EXTRACTION_FAILED` whose `cause.code === "ENVELOPE_NOT_FOUND"` is
   retried with the existing backoff (max 3 attempts, 5s/10s/20s), like
   `TIMEOUT` and `RATE_LIMITED`. Keep `ENVELOPE_MALFORMED_JSON` and
   `ENVELOPE_VALIDATION_FAILED` terminal.
2. Update `docs/adr/0010-dispatch-retry-pattern.md` to record the refined
   retry set and why the no-envelope class is transient while
   present-but-wrong emissions are permanent.
3. Add regression tests in `tests/engine/dispatch.test.ts`:
   - a spawner whose output is prose/no-envelope fails attempt 1, then emits a
     valid envelope on attempt 2 — `runAgent` retries and returns the envelope,
   - a spawner whose output is a malformed-but-present envelope
     (`<agent_result>{ not json }</agent_result>`) is NOT retried (spawn called
     exactly once) and surfaces `ENVELOPE_EXTRACTION_FAILED`,
   - a validation-failure envelope (`status: "unknown"`) is NOT retried
     (spawn called exactly once) and surfaces `ENVELOPE_VALIDATION_FAILED`.
4. Confirm the E2E intake recovers on a garbage emission without manual
   intervention.

**Blocked by:** None.

**Status:** ready-for-agent

- [ ] No-envelope extraction failures are retried with backoff.
- [ ] Malformed/validation failures still fail fast with a single spawn.
- [ ] ADR-0010 documents the refined retry set.
- [ ] Regression tests added.
- [ ] Bug report referenced from PR description.