# Bug report: ENVELOPE_VALIDATION_FAILED when operation_id is empty and an evidence_ref lacks artifact_id

## Summary

During the 2026-09-20 E2E re-run (Phase B, intake 01), dispatch dies with:

```
ENVELOPE_VALIDATION_FAILED — operation_id: String must contain at least 1
character(s); evidence_refs.0.artifact_id: Required
```

The Triage worker emitted an envelope where:
1. `operation_id` is present but an empty string (`""`),
2. `evidence_refs` contains an entry citing a file the worker read (the stderr
   tail shows the worker globbed and read `lib/state-machine.ts`) but the ref
   object has no usable `artifact_id`.

Both are the same family as #07 (normalizer only defaults *missing* fields, not
*invalid* present values): `lib/engine/envelope.ts:902` sets `operation_id`
only when the key is absent, and nothing sanitizes `evidence_refs` entries
missing `artifact_id`. Such refs are noise — an evidence ref must reference an
artifact produced in this result (the #06 policy), and one without `artifact_id`
can never resolve downstream, so the right coercion is to drop it and record a
warning.

## Steps to reproduce

Run `bash /tmp/capstone-todo/e2e/dsf-e2e.sh`; intake intermittently fails with
`ENVELOPE_VALIDATION_FAILED` citing `operation_id` and `evidence_refs.0.artifact_id`.

## Expected behavior

- `operation_id: ""` (empty string) is treated like missing and defaulted (e.g.
  `dispatch-<timestamp>`).
- `evidence_refs` entries that have no non-empty `artifact_id` are dropped from
  the envelope, and a warning is recorded explaining they were discarded.
- The envelope then validates and intake proceeds.

## Observed behavior

`ENVELOPE_VALIDATION_FAILED` kills intake on the stochastic emission.

## Root cause

`lib/engine/envelope.ts:902` — defaults only `!("operation_id" in p)`; empty
string passes. No sanitization pass for `evidence_refs` array members.

## Suggested fix

In the frame-defaulting block (around lines 900-912):
- `if (!p.operation_id)` instead of `!("operation_id" in p)`.
- Filter `evidence_refs` to keep only entries whose `artifact_id` is a non-empty
  string; push a `warnings` entry naming the dropped count.

## Source location

- `lib/engine/envelope.ts:902-912` — frame defaulting block