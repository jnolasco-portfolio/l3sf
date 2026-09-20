# 09: Coerce empty operation_id and drop evidence_refs entries without artifact_id

The Triage worker intermittently emits an envelope whose `operation_id` is an empty string and whose `evidence_refs` includes an entry citing a file it read but without a usable `artifact_id`. Both pass the normalizer (it only defaults *missing* fields) and then fail `DispatchEnvelopeSchema`, aborting intake with `ENVELOPE_VALIDATION_FAILED`.

**Found during E2E on 2026-09-20** (`/tmp/capstone-todo/e2e/dsf-e2e.sh` Phase B, intake 01). Bug report: `.scratch/dsf-e2e-audit-2026-09-19/bug-reports/09-empty-opid-and-bad-evidence-ref.md`.

**What to build:**

1. In `lib/engine/envelope.ts` frame defaulting (lines ~900-912):
   - Default `operation_id` when it is missing **or** an empty string.
   - Filter `evidence_refs` to keep only entries with a non-empty string `artifact_id`; record a warning naming how many were dropped.
2. Confirm the envelope then validates (empty `operation_id` becomes `dispatch-...`; bad refs gone).
3. Add regression tests in `tests/engine/envelope.test.ts`:
   - empty-string `operation_id` is defaulted and envelope validates,
   - `evidence_refs` with a ref lacking `artifact_id` is dropped, warning recorded, envelope validates,
   - valid refs survive drop pass.
4. Valid envelopes must be unchanged.

**Blocked by:** None.

**Status:** ready-for-agent

- [ ] Empty-string `operation_id` defaulted in normalization.
- [ ] `evidence_refs` entries without `artifact_id` dropped, warning added.
- [ ] Regression tests added.
- [ ] Valid envelopes pass unchanged.
- [ ] Bug report referenced from PR description.