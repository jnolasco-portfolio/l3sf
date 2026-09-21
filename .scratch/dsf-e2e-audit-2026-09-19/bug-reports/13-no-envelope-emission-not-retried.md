# Bug report: no-envelope garbage emission kills intake instead of retrying

## Summary

During the 2026-09-20 E2E re-run (Phase B, intake 02 — sqlite-schema-and-repo),
dispatch fails with:

```
ENVELOPE_EXTRACTION_FAILED — dispatch(triage): ENVELOPE_EXTRACTION_FAILED —
found '</agent_result>' at offset 0 but no matching '<agent_result>' opening
tag before it; stdout: </agent_result></arg_value>
</tool_call>
```

The archived worker stdout (`.../.dsf-debug/triage-2026-09-20T23-47-17-108Z.stdout`,
41 bytes) is a stray `</agent_result>` closing tag followed by the tail of an
opencode tool-call wrapper — **no `<agent_result>` opening tag and no envelope
content anywhere in the output**. The model flaked: instead of emitting an
envelope it emitted an empty fragment.

## Steps to reproduce

Run `bash /tmp/capstone-todo/e2e/dsf-e2e.sh`; an intake intermittently fails
with `ENVELOPE_EXTRACTION_FAILED` citing a missing opening tag (or "no opencode
text events found"). The worker's entire stdout contains no extractable
envelope.

## Expected behavior

An emission that contains **no envelope at all** is a transient model failure
(the model produces one on the next attempt), the same empirical class as
`TIMEOUT` and `RATE_LIMITED` — both of which the Dispatch Primitive retries
with backoff. The intake should retry and self-heal rather than die. Envelope
emissions that are present-but-wrong (`ENVELOPE_MALFORMED_JSON`,
`ENVELOPE_VALIDATION_FAILED`) must stay terminal — those are systematic model
bugs (cf. ticket 12) and retrying them masks the defect.

## Observed behavior

`runAgent`'s retry predicate (`lib/engine/dispatch.ts:250-252`) only matches
`TIMEOUT` and `RATE_LIMITED`; the `ENVELOPE_NOT_FOUND` extraction class throws a
terminal `ENVELOPE_EXTRACTION_FAILED` and intake dies.

## Root cause

`runAgent` treats every `ENVELOPE_EXTRACTION_FAILED` as permanent
(ADR-0010 "Permanent errors: All others surface immediately"), including the
sub-class where the worker emitted no envelope content at all.

## Suggested fix

In `lib/engine/dispatch.ts`, extend the retry predicate to also match
`ENVELOPE_EXTRACTION_FAILED` whose `cause.code === "ENVELOPE_NOT_FOUND"` (the
ExtractError is already attached as the DispatchError cause). Keep
`ENVELOPE_MALFORMED_JSON` and `ENVELOPE_VALIDATION_FAILED` terminal. Record the
refinement in ADR-0010.

## Source location

- `lib/engine/dispatch.ts:233-262` — `runAgent` retry loop
- `lib/engine/dispatch.ts:250-252` — retry predicate (TIMEOUT/RATE_LIMITED only)
- `lib/engine/dispatch.ts:410-420` — `extractErrorToDispatchCode` (collapses
  `ENVELOPE_NOT_FOUND` and `ENVELOPE_MALFORMED_JSON` into
  `ENVELOPE_EXTRACTION_FAILED`)