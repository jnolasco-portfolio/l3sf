# 07: Coerce string/boolean is_duplicate variants in the triage duplicate_analysis normalizer

The Triage worker emitted `duplicate_analysis.is_duplicate` as a string-ish value that failed the `true | false | "uncertain"` union, killing intake 02 with `ENVELOPE_VALIDATION_FAILED — is_duplicate: Invalid input`. The envelope normalizer defaults a *missing* `is_duplicate` but does not coerce a *present-but-invalid* one.

**Found during E2E on 2026-09-20** (`/tmp/capstone-todo/e2e/dsf-e2e.sh` Phase B). Bug report: `.scratch/dsf-e2e-audit-2026-09-19/bug-reports/07-is-duplicate-coercion.md`.

**What to build:**

1. In `lib/engine/envelope.ts` duplicate_analysis normalizer (~line 892-899), coerce `is_duplicate` onto valid literals:
   - `true` / `"true"` / `"yes"` / `"y"` → `true`
   - `false` / `"false"` / `"no"` / `"n"` / `null` / `""` → `false`
   - `"uncertain"` / `"maybe"` / `"unknown"` → `"uncertain"`
   - anything else → `false`
2. Add regression tests in `tests/engine/envelope.test.ts` covering each coercion (string bool, null, empty string, mixed case).
3. Existing valid envelopes (literal true/false/"uncertain") must be unchanged.

**Blocked by:** None.

**Status:** done

Landed as `ee5adf5` (fix(envelope): coerce string-boolean is_duplicate onto valid literals). All 720 tests pass.

- [ ] is_duplicate coercion handles string bools, null, empty string.
- [ ] Regression tests added in envelope.test.ts.
- [ ] Valid literals pass unchanged.
- [ ] Bug report referenced from PR description.