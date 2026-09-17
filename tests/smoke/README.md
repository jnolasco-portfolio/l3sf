# DSF end-to-end smoke test

This is the canonical **"DSF works end-to-end" proof for the v0 release**.

The smoke test (`tests/smoke/full-workflow-smoke.test.ts`) drives **one ticket
from `needs-triage` to `done`** through the full Workflow. It is the v0
acceptance criterion:

> On a fresh `git clone` of an upstream project that copies in the DSF bundle,
> running this smoke test must produce a `done` ticket with a complete, valid
> `## Audit` history covering every transition.

## How it works

1. The test builds a scratch "fresh clone" tree and seeds a single ticket at
   `Status: needs-triage` (exactly what the Orchestrator creates on a user
   request).
2. It feeds a fixed sequence of **canned `agent_result` envelopes**
   (`tests/smoke/canned-envelopes.ts`) through `decideTransition` — the same
   decision procedure the Orchestrator runs at runtime — writing each accepted
   transition to disk under the per-ticket lock.
3. The canned envelopes exercise **all six Sub-agents in order**:
   Triage → Refine → Implement → Review → Verify → Merge, plus the
   Orchestrator's inline CI step.
4. It exercises **both human gates**: the refinement approval
   (`spec-awaiting-human`, T08) and the merge approval
   (`awaiting-human-decision`, T26), both recorded by a `human` actor.
5. It asserts the final ticket is in `done` with a complete
   `## Audit` history covering every transition in order, every audit event
   schema-valid, and no `.tmp`/`.lock` residue.

Because Sub-agent responses are stubbed, the run is deterministic and
LLM-independent.

## Failing loudly

The runner exits **non-zero** (a failed assertion) if:

- **any transition fails** — a canned envelope is rejected instead of
  advancing the ticket;
- **any audit event is malformed** — `readTicket` throws on a malformed
  `## Audit`, and every event is additionally checked against the audit schema;
- **any human gate is bypassed** — two dedicated tests prove a skip of the
  refinement or merge approval gate is rejected and leaves the ticket parked at
  the gate.

## Running it

```sh
npm run smoke      # just the smoke test
```

The smoke test is also wired into the full suite (`npm test`).

## The six Sub-agents and the two gates, mapped to transitions

| Step | Actor (canned envelope) | Transition |
| --- | --- | --- |
| 1 | Triage (`dsf-triage`) | `T02` needs-triage → ready-to-spec |
| 2 | Refine (`dsf-refine`) | `T06` ready-to-spec → spec-awaiting-human |
| 3 | **Human gate 1: refinement approval** (`human-approver`) | `T08` spec-awaiting-human → ready-to-implement |
| 4 | Implement (`dsf-implement`) | `T11` ready-to-implement → ready-for-ci |
| 5 | Inline CI (`dsf-orchestrator`) | `T13` ready-for-ci → ready-for-review |
| 6 | Review (`dsf-review`) | `T18` ready-for-review → ready-for-verify |
| 7 | Verify (`dsf-verify`) | `T20` ready-for-verify → awaiting-human-decision |
| 8 | **Human gate 2: merge approval** (`human-approver`) | `T26` awaiting-human-decision → ready-to-merge |
| 9 | Merge (`dsf-merge`) | `T28` ready-to-merge → done |

The canned envelopes deliberately thread the same ground truth through the whole
chain (spec/ac versions `1.0.0`/`1.1.0`, implementation commit `abc1234`) so the
audit-trail reference checks — the Verify step validating the exact T11 commit,
the Merge step resolving T18/T20/T26 artifacts — are exercised end to end.