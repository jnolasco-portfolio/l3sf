# Bug report: dependencies/risks emitted as object instead of array

## Summary

During the 2026-09-20 E2E re-run (Phase B, intake 06 — polish error states),
dispatch fails with:

```
ENVELOPE_VALIDATION_FAILED — triage_analysis.classification.dependencies:
Expected array, received object
```

The archived worker stdout shows the model emitted `dependencies` and
`risks` as object-shaped values inside the XML-like `<triage_analysis>` block
instead of arrays. The existing repair steps (fence-strip, brace-isolate,
trailing-comma drop, missing-bracket insertion, missing-brace wrap) do not
restructure nested fields when their shape is wrong.

## Steps to reproduce

Run `bash /tmp/capstone-todo/e2e/dsf-e2e.sh`; intake of some ticket
intermittently fails with `ENVELOPE_VALIDATION_FAILED` citing a field that
has the wrong JSON type (object instead of array, or vice versa).

## Expected behavior

After the structured repair passes, a last-resort parse attempt should use
`jsonrepair` (already in `package.json`) to fix common type mismatches before
falling back to `tryXmlToJson`. The envelope should validate and intake should
proceed.

## Observed behavior

`ENVELOPE_VALIDATION_FAILED` kills intake when the LLM emits structurally
wrong shapes (e.g. `dependencies: {...}` instead of `dependencies: [...]`).

## Root cause

`lib/engine/envelope.ts` `tryRepairJson` only handles common surface-level
mistakes; it does not repair nested field types.

## Suggested fix

Import `jsonrepair` (already a dependency) and add a final repair attempt
after the existing steps:
```ts
import { repair } from "jsonrepair";
// ...
try {
  const repaired = repair(candidate);
  if (repaired !== null && typeof repaired === "object") return repaired;
} catch { /* fall through */ }
```

## Source location

- `lib/engine/envelope.ts:650-740` — `tryRepairJson` function
