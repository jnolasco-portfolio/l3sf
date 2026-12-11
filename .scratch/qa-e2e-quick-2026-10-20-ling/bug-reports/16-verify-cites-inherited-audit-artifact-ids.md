# Bug report 16 — the verify envelope cited an artifact id it did not produce (the audit's inherited ids)

**Sweep:** `qa-e2e-quick-2026-10-20-ling` (round 3, ticket 05, verify dispatch 1), 2026-10-20
**Severity:** low-medium (flaky: the guard refused the dispatch, the re-dispatch passed; the corridor stalled for one dispatch)
**Status:** OPEN at report time — routed upstream as `verify-audit-evidence-ids/01`

## What happened

The first verify dispatch for ticket 05 (FR-3) was refused:

```
{"kind":"refused","refusalCode":"DISPATCH_REJECTED","message":"transition T20 references stale evidence: some evidence_refs do not resolve to artifacts produced in this agent_result"}
```

The Orchestrator's `allEvidenceResolved` (`lib/orchestrator-decide.ts`) requires every `evidence_refs[]` entry of the envelope to resolve to a row of that same dispatch's `output_artifacts[]`. The verify envelope cited at least one id it did not produce. The ids available to the role are inherited: the ticket's `## Audit` rows carry `ci-test-report`, `ci-build-log`, and `verification-report` from the earlier CI and review dispatches, and the verify role read the ticket (its Inputs tell it to).

The second verify dispatch passed (`T20 → awaiting-human-decision`, FR-3 verified at the exact-commit pin `3ce5228`, suite 19/19 green).

## Root cause

`l3sf-implement.md`'s Inputs section states that the audit's prior events are history, not current state (the fix for bug 06, "implement envelopes re-quoted prior dispatches' findings as their own state"). `l3sf-verify.md` has no equivalent clause: its Inputs bullet says only "Read it for the Status, the request body, and the audit context", and the Hard rule ("Never cite a non-produced artifact as evidence") states the rule without telling the role that the ids it can see in the audit are exactly the ones it must not cite. The verify role reads the audit, sees artifact ids, and cites one.

## Fix

Routed upstream as `verify-audit-evidence-ids/01`: one clause in `l3sf-verify.md`'s Inputs section that names the inherited ids as history, pointing at the existing Hard rule. No new rule, no new section.

## Scope

Low: the guard caught it and the corridor recovered on the re-dispatch. The finding is that the guard fires on a plausible reading of the role's inputs, which costs a dispatch each time it happens.
