# Bug report: array fields emitted as scalar strings fail validation (dependencies)

## Summary

During the 2026-09-20 E2E re-run (Phase B, intake 01 — project-bootstrap),
dispatch fails with:

```
ENVELOPE_VALIDATION_FAILED — dispatch(triage): ENVELOPE_VALIDATION_FAILED —
triage_analysis.classification.dependencies: Invalid input: expected array,
received string; stdout: ..."dependencies": "",
      "risks": "low"...
```

The worker emitted the array-type fields as scalar strings:
`"dependencies": ""` and `"risks": "low"`. `risks` survives because the
existing normalization wraps string `risks` into an array — but `dependencies`
has no such wrap, so it fails schema validation and intake dies.

The same class as ticket 12 (wrong-shaped array fields) but a new shape:
scalar string, not object. `coerceArrayFields`
(`lib/engine/envelope_impl/extractor.ts`) only repaired object-typed values,
not scalar strings.

## Steps to reproduce

Run `bash /tmp/capstone-todo/e2e/dsf-e2e.sh`; an intake intermittently fails
with `ENVELOPE_VALIDATION_FAILED` citing `classification.dependencies: expected
array, received string` (or `risks`). The archived worker stdout shows the
emitted value is a bare string.

## Expected behavior

Array-type fields must survive whatever shape the LLM picks: an empty string
carries no item and should become `[]`, a non-empty string should be wrapped as
a single-element array (mirroring the existing `risks` string wrap), and object
shapes should keep the existing `Object.values` flattening (ticket 12).

## Observed behavior

`dependencies: ""` passes through uncoerced and validation rejects the whole
envelope, killing intake.

## Root cause

`coerceArrayFields` coercion predicate only triggers for
`typeof val === "object"`; scalar strings are left untouched, and the
normalization that wraps string `risks` has no `dependencies` counterpart.

## Suggested fix

In `coerceArrayFields`, coerce every array field value to an array: `null`/
`undefined` → `[]`, objects → `Object.values` (existing rule, flattening the
single-array-value XML case), empty/whitespace strings → `[]`, any other scalar
(string/number/boolean) → `[value]`.

## Source location

- `lib/engine/envelope_impl/extractor.ts:88-120` — `coerceArrayFields`
- `lib/engine/envelope_impl/extractor.ts` `extractEnvelope` normalization —
  wraps string `risks` but not `dependencies`