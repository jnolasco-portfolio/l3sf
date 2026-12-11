# 09: T23 → ship (T26) route dead-ends at merge — verification artifact resolves only from T20

**Severity:** High (pipeline integrity: legal human-approved route is unmergeable)
**Phase surfaced:** C7, `/tmp/qa-todo-app` ticket 12, sweep `qa-e2e-2026-10-16-full-rerun`
**Date:** 2026-10-17

## Symptom

Ticket 12 verified honestly as `result: blocked` in the verification analysis:
AC-7 fully verified at `4dfc04e`; AC-1..AC-6 `not_run` because FR-1..FR-6 land
in their own tickets (06–11). `blocked` forces T23
(`ready-for-verify → awaiting-human-decision`). The human approved the scoped
`not_run` set via `answer-gate --decision=ship`, recording T26 with a rationale
naming exactly which criteria are intentionally not_run and why.

The merge dispatch then refused, and the ticket is permanently stuck at
`ready-to-merge`:

```
refused DISPATCH_REJECTED: transition T28 requires
merge_analysis.merge_record.verification_artifact_id to resolve to the
passing verification in ## Audit (T20: '(none)') but was 'verification-unknown'
```

## Root cause

The dispatch verb inserts the merge input
`verification_artifact_id = verificationPassFromAudit(ticket.auditEvents)`
(`lib/engine/verbs/dispatch.ts:536`), and `verificationPassFromAudit`
(`lib/merge-analysis.ts:448`) looks **only** at transition-id `T20` events.
A T23 destination event — same from-state, same to-state, human-gated — is
ignored, so a verification that was reviewed and accepted by a human can never
supply merge evidence. `verification-unknown` then fails the merge envelope's
own validation.

## Expected

The merge guard must treat a human-approved verification as verified evidence:
resolve the artifact from the **T23** verification event (the same
`evidenceArtifactFromAudit` mechanism works — T23 events carry
`evidence_refs`), or let `answer-gate ship` on a T23 state reference the
verification artifact in the T26 event and have the merge guard accept either
T20 or a T26 whose referenced verification exists. The current shape approves
the work as human and then forbids the merge the human just authorized.

## Actual

Legal route `ready-for-verify → T23 → ship/T26 → [merge]` has no terminal.
T28 can only ever graduate tickets whose verify returned `pass` (T20).

## Reproduction

1. Ticket whose spec ACs span multiple tickets (like every bridge ticket of a
   sliced spec): verify marks the other tickets' ACs `not_run`; result is
   `blocked` (the envelope contract forces this — `pass` requires no not_run
   criteria).
2. `l3sf answer-gate <NN> --decision=ship` → T26 recorded with rationale.
3. `l3sf dispatch <NN>` → the refusal above.
