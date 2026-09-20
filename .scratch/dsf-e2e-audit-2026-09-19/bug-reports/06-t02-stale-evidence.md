# Bug report: T02 rejects on unresolved evidence_refs even though evidence is not required

## Summary

During the 2026-09-20 E2E re-run, Phase B intake of ticket 01 fails with:

```
INTAKE_DISPATCH_REFUSED — transition T02 references stale evidence: some evidence_refs do not resolve to artifacts produced in this agent_result
```

The Triage worker cites the intake identity file as evidence (`evidence_refs: [{ artifact_id: "e2e-identity-01" }]`) without producing an `output_artifact`. Under `TRANSITION_POLICY.T02`, `requiresEvidence` is `false`, so T02 should not require evidence at all — yet `decideTransition` Step 6 (`lib/orchestrator-decide.ts:509-524`) rejects unconditionally whenever any `evidence_ref` does not resolve, regardless of whether the transition's policy requires evidence.

## Steps to reproduce

1. `bash /tmp/capstone-todo/e2e/dsf-e2e.sh` with a real opencode + LLM worker.
2. The Triage worker returns an envelope with `evidence_refs` pointing at the source identity file but `output_artifacts: []`.
3. `decideTransition` rejects T02 with "references stale evidence".

## Expected behavior

Transitions whose policy sets `requiresEvidence: false` (e.g. T02, T01, T03, gate-free state entries) should not be rejected for stale evidence refs. The stale-evidence check should only gate transitions that actually require evidence.

## Observed behavior

Any non-resolving `evidence_ref` on a no-evidence transition hard-fails the transition.

## Root cause

`lib/orchestrator-decide.ts:509-524` — the Step 6 stale-evidence check runs for every transition; it should be guarded by `policy.requiresEvidence` (or otherwise only enforce resolution when evidence is actually required).

## Suggested fix

Guard the Step 6 stale-evidence rejection with the transition policy: only reject unresolved refs when `policy.requiresEvidence` is true. Keep the existing `test("decideTransition: stale evidence ... is rejected")` passing, since it exercises a requires-evidence transition — or add a new test that a no-evidence transition (T02) passes with non-resolving refs.

## Source location

- `lib/orchestrator-decide.ts:509-524` — the stale-evidence check
- `lib/orchestrator-decide.ts:57-59` — T02 policy (`requiresEvidence: false`)