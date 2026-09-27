# DSF end-to-end smoke test

This is the canonical **"DSF works end-to-end" proof for the v0 release**.

The smoke test (`tests/smoke/full-workflow-smoke.test.ts`) drives **one ticket
from `needs-triage` to `done`** through the real CLI seam (`tsx bin/dsf.ts`) with
a mock `opencode`. It is the v0 acceptance criterion:

> On a fresh `git clone` of an upstream project that has just had the
> per-target docs surface written (by the vendored `setup-matt-pocock-skills`
> skill), with DSF installed once on the factory machine (`DSF_HOME`), running
> this smoke test must produce a `done` ticket with a complete, valid
> `## Audit` history covering every transition.

The harness flow (ADR-0009) replaces the previous copy-paste acceptance
criterion: the target carries only the per-target docs surface (`AGENTS.md`,
`docs/agents/*.md`); DSF's `bin/`, `lib/`, `agents/`, `skills/`, and
`package.json` edits are NOT preloaded into the target.

## How it works

1. `dsf-workflow.ts` builds a scratch "fresh clone" tree and seeds a single
   ticket at `Status: needs-triage` (exactly what the Orchestrator creates on a
   user request).
2. Each `dsf dispatch <NN>` Sub-agent step resolves its Sub-agent response to a
   **canned `agent_result` envelope** from
   `tests/smoke/canned-envelopes/happy-path.json`, emitted by the replay driver
   (`tests/engine/replay-driver.mjs`) standing in for the real `opencode` binary
   (via `OPENCODE_BIN`). The `dsf answer-gate <NN>` steps are answered directly
   by the test (a `human` actor), so no worker is ever spawned for a gate.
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
LLM-independent, and it needs neither a network nor a real `opencode` install.
The harness-driven smoke is CI-stable.

## Failing loudly

The runner exits **non-zero** (a failed assertion) if:

- **any transition fails** — a canned envelope is rejected instead of
  advancing the ticket;
- **any audit event is malformed** — `readTicket` throws on a malformed
  `## Audit`, and every event is additionally checked against the audit schema;
- **any human gate is crossed through `dsf dispatch`** — two dedicated tests
  park a ticket at each gate and prove `TICKET_NOT_DISPATCHABLE` (exit 1,
  no audit event, status unchanged), so the only route across a gate is the
  `dsf answer-gate` human command. The library-level rejection of an
  orchestrator envelope that claims a crossing transition without approval
  evidence is covered in `tests/orchestrator-decide.test.ts`.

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
| 3 | **Human gate 1: refinement approval** (`human-answer-gate`) | `T08` spec-awaiting-human → ready-to-implement |
| 4 | Implement (`dsf-implement`) | `T11` ready-to-implement → ready-for-ci |
| 5 | Inline CI (`dsf-orchestrator`) | `T13` ready-for-ci → ready-for-review |
| 6 | Review (`dsf-review`) | `T18` ready-for-review → ready-for-verify |
| 7 | Verify (`dsf-verify`) | `T20` ready-for-verify → awaiting-human-decision |
| 8 | **Human gate 2: merge approval** (`human-answer-gate`) | `T26` awaiting-human-decision → ready-to-merge |
| 9 | Merge (`dsf-merge`) | `T28` ready-to-merge → done |

The canned envelopes deliberately thread the same ground truth through the whole
chain (spec/ac versions `1.0.0`/`1.1.0`, implementation commit `abc1234`) so the
audit-trail reference checks — the Verify step validating the exact T11 commit,
the Merge step resolving T18/T20/T26 artifacts — are exercised end to end.

> **One dynamic id.** `dsf answer-gate` generates the T26 approval artifact id
> at runtime (`randomUUID`), and `decide` T28 resolves that id from the audit
> (`mergeApprovalFromAudit`). The merge envelope in `happy-path.json` therefore
> carries a placeholder; `dsf-workflow.ts` patches it from the ticket's audit
> before the final dispatch — exactly as a real Merge Sub-agent would observe it.

## Harness flow vs. copy-paste flow

Under ADR-0001 (the previous acceptance criterion) the test preloaded
`.opencode/{agents,skills}/dsf-*` into the target. Under ADR-0009 the test
does NOT preload those files; the harness flow is the only path. A
target that carries `.opencode/agents/dsf-triage.md` would shadow the
Harness's agent prompts. The Harness ships the agents and skills under
`<DSF_HOME>/.opencode/`; the target carries only the docs surface, written
by the vendored `setup-matt-pocock-skills` skill.