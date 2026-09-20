# Bug report: envelope validation fails when the worker emits a string boolean for is_duplicate

## Summary

During the 2026-09-20 E2E re-run, Phase B intake of ticket 02 fails with:

```
INTAKE_DISPATCH_REFUSED — dispatch failed: ENVELOPE_VALIDATION_FAILED — dispatch(triage): ENVELOPE_VALIDATION_FAILED — triage_analysis.duplicate_analysis.is_duplicate: Invalid input; stderr: ...
```

The Triage worker emitted an `is_duplicate` value that is not one of `true | false | "uncertain"`. The envelope normalization (`lib/engine/envelope.ts:895`) only supplies a default when the key is missing; when the worker writes a string like `"false"`, `"no"`, or `null`, the value is left untouched and the Zod schema rejects it.

## Steps to reproduce

1. `bash /tmp/capstone-todo/e2e/dsf-e2e.sh` with a real opencode + LLM worker.
2. The Triage worker's `triage_analysis.duplicate_analysis.is_duplicate` arrives as a non-literal value (e.g. `"false"` or `null`).
3. `extractEnvelope` returns `ENVELOPE_VALIDATION_FAILED`.

## Expected behavior

The envelope normalizer coerces common string/boolean variants (`"true"`/`"false"`/`"no"`/`"yes"`/`null`) onto the three valid literals, mirroring what it already does for `work_type`/`urgency`/`impact`.

## Observed behavior

`ENVELOPE_VALIDATION_FAILED` with `is_duplicate: Invalid input`; intake dies.

## Root cause

`lib/engine/envelope.ts:892-899` — the `duplicate_analysis` normalizer defaults missing keys but does not coerce present-but-invalid `is_duplicate` values.

## Suggested fix

In the `duplicate_analysis` branch, coerce `is_duplicate`:
- `true`, `"true"`, `"yes"`, `"y"` → `true`
- `false`, `"false"`, `"no"`, `"n"`, `null`, `""` → `false`
- `"uncertain"`, `"maybe"`, `"unknown"` → `"uncertain"`
- anything else → `false` (and record a warning)

Add regression tests for each coercion.

## Source location

- `lib/engine/envelope.ts:892-899` — duplicate_analysis normalizer
- `lib/engine/envelope.ts:147-156` — TriageDuplicateAnalysisSchema (`is_duplicate` union)