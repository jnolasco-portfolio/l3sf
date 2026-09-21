# 14: Coerce scalar-string emissions of array fields into arrays

The Triage worker frequently emits the array-type fields (`dependencies`,
`risks`, `candidate_ticket_ids`) as the wrong shape. Ticket 12 fixed the
object-shaped case (`{"01": "bootstrap"}`) and string `risks` already get
wrapped by the existing normalization — but a **scalar string** `dependencies`
(e.g. `"dependencies": ""`) falls through both and fails schema validation
(`expected array, received string`), killing intake.

**Found during E2E on 2026-09-20** (`/tmp/capstone-todo/e2e/dsf-e2e.sh` Phase B,
intake 01: `triage_analysis.classification.dependencies: Invalid input:
expected array, received string`; worker emitted `dependencies: ""` and
`risks: "low"`). Bug report:
`.scratch/dsf-e2e-audit-2026-09-19/bug-reports/14-scalar-string-array-fields.md`.

**What to build:**

1. In `lib/engine/envelope_impl/extractor.ts` `coerceArrayFields`, coerce every
   array-field value to an array: `null`/`undefined` → `[]`; object → existing
   `Object.values` flatten (ticket 12 rule); empty/whitespace string → `[]`;
   any other scalar → `[value]`.
2. Add a regression test in `tests/engine/envelope.test.ts`:
   - `dependencies: ""` and `risks: "low"` in a classification extract as
     `[]` and `["low"]`.
3. Valid envelopes and the object-shaped repro (ticket 12) still pass.

**Blocked by:** None.

**Status:** done

- [x] Scalar-string array-field emissions coerced to arrays.
- [x] Empty-string emissions coerce to `[]` (no phantom item).
- [x] Regression test added; ticket-12 object repro still passes.
- [x] Bug report referenced from PR description.