# 06: T02 rejects on unresolved evidence_refs although evidence is not required

The Triage worker cites the intake identity (`evidence_refs: [{ artifact_id: "e2e-identity-01" }]`) without producing an artifact. `decideTransition` Step 6 (`lib/orchestrator-decide.ts:509-524`) rejects the transition whenever any evidence_ref does not resolve, even for transitions whose policy has `requiresEvidence: false` (T02 is such a transition: `lib/orchestrator-decide.ts:59`). Intake of ticket 01 then dies with `INTAKE_DISPATCH_REFUSED — transition T02 references stale evidence`.

**Found during E2E on 2026-09-20** (`/tmp/capstone-todo/e2e/dsf-e2e.sh` Phase B). Bug report at `.scratch/dsf-e2e-audit-2026-09-19/bug-reports/06-t02-stale-evidence.md`.

**What to build:**

1. In `lib/orchestrator-decide.ts`, guard the Step 6 stale-evidence rejection (lines ~509-524) so it only fires when the transition's policy actually requires evidence (`policy.requiresEvidence === true`). No-evidence transitions (T02, T01, T03, T08-without-evidence, T26) must tolerate non-resolving refs.
2. Keep the existing `test("decideTransition: stale evidence (ref not produced in this invocation) is rejected")` green — it exercises a requires-evidence transition.
3. Add a regression test asserting that a no-evidence transition (e.g. T02 from `needs-triage` to `ready-to-spec`) transitions successfully even when `evidence_refs` do not resolve to any `output_artifact`.
4. Cross-check the security-relevant transitions (T08/T26 approvals, merge) still refuse on stale refs.

**Blocked by:** None.

**Status:** done

Landed as `083a08e` (fix(decide): gate stale-evidence rejection on requiresEvidence). All 719 tests pass.

- [ ] Stale-evidence rejection is gated on `policy.requiresEvidence`.
- [ ] T02 (no-evidence) passes even with non-resolving refs.
- [ ] Existing stale-evidence rejection test stays green.
- [ ] Regression test added for the no-evidence case.
- [ ] Bug report referenced from PR description.