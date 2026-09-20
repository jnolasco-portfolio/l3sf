# 11: Default missing `status` in the envelope normalizer

The Triage worker intermittently emits a partial envelope that contains
`triage_analysis`, `agent`, `ticket_id`, and `proposed_state` but omits
`status`. The normalizer defaults every other missing frame field *except*
`status`, so `DispatchEnvelopeSchema` rejects the parsed object with
`status: Required`.

**Found during E2E on 2026-09-20** (`/tmp/capstone-todo/e2e/dsf-e2e.sh` Phase B,
intake 05). The archived raw stdout (`.scratch/todo-app/.dsf-debug/triage-*.stdout`)
shows the exact malformed emission. Bug report:
`.scratch/dsf-e2e-audit-2026-09-19/bug-reports/11-missing-status.md`.

**What to build:**

1. In `lib/engine/envelope.ts` frame defaulting (~lines 898-930):
   - Add `if (!p.status) p.status = "succeeded"` alongside the existing defaults.
2. Add a regression test in `tests/engine/envelope.test.ts`:
   - envelope missing `status` field is defaulted to `"succeeded"` and validates.
3. Valid envelopes must be unchanged.

**Blocked by:** None.

**Status:** ready-for-agent

- [ ] Missing `status` defaulted to `"succeeded"` in normalization.
- [ ] Regression test added.
- [ ] Valid envelopes pass unchanged.
- [ ] Bug report referenced from PR description.