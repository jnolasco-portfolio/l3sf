# Bug report: ENVELOPE_VALIDATION_FAILED when the worker omits `status` from the envelope

## Summary

During the 2026-09-20 E2E re-run (Phase B, intake 05 — smoke script + README),
dispatch dies with:

```
ENVELOPE_VALIDATION_FAILED — status: Required
```

The archived worker stdout (`.scratch/todo-app/.dsf-debug/triage-*.stdout`,
filed as ticket 10) shows the model emitted a nearly-complete triage envelope:

```json
{
  "agent":"dsf-triage",
  "request_id":"triage-05-smoke-script-readme",
  "ticket_id":"/tmp/capstone-todo/.scratch/todo-app/issues/05-smoke-script-readme.md",
  "proposed_state":"ready-to-spec",
  "triage_analysis":{ ... }
}
```

Fields missing: `operation_id`, `status`, `current_state_observed`, `reason`,
`output_artifacts`, `evidence_refs`, `warnings`, `errors`, `created_at`.
The normalizer (lib/engine/envelope.ts frame-defaulting block) defaults all of
these *except* `status` — which remains absent and fails
`DispatchEnvelopeSchema` (`z.enum(AGENT_RESULT_STATUSES)`).

## Steps to reproduce

Run `bash /tmp/capstone-todo/e2e/dsf-e2e.sh`; intake of some ticket
intermittently fails with `ENVELOPE_VALIDATION_FAILED — status: Required`.
Archived stdouts in `.scratch/<feature>/.dsf-debug/` show the model emitted
triage_analysis-shaped JSON without wrapping it in the envelope frame.

## Expected behavior

The normalizer should treat a missing `status` like a missing `operation_id`:
default it (to `"succeeded"`). The envelope then validates and intake
proceeds.

## Observed behavior

`ENVELOPE_VALIDATION_FAILED` kills intake on the stochastic emission.

## Root cause

`lib/engine/envelope.ts` frame-defaulting block — `status` is not listed among
the coerced defaults.

## Suggested fix

Add `if (!p.status) p.status = "succeeded"` alongside the existing frame
defaults. Add regression tests for a triage envelope missing `status` that
defaults to `"succeeded"`.

## Source location

- `lib/engine/envelope.ts:898-930` — frame defaulting block