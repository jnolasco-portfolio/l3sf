# Dark Software Factory

The local-LLM agentic software factory this repo defines; a bundle of one Orchestrator agent, six Sub-agents, and six DSF-runtime skills that drive tickets through a canonical state machine from `needs-triage` to `done`.

## Core entities

**Factory**:
The Dark Software Factory itself; the per-project copy-pasted bundle of agents and skills this repo ships.
_Avoid_: pipeline, CI system.

**Orchestrator**:
The opencode primary agent authorized to change Canonical ticket state; delegates all work to Sub-agents.
_Avoid_: coordinator, dispatcher.

**Sub-agent**:
An opencode subagent defined by the Factory (Triage, Refine, Implement, Review, Verify, Merge); receives delegated work only from the Orchestrator.
_Avoid_: worker, helper.

## Workflow concepts

**Workflow**:
A single ticket's progression through the canonical state machine from `needs-triage` to `done` or `wontfix`.
_Avoid_: pipeline, lifecycle.

**Serialized (workflow)**:
At most one ticket is in active execution across the Factory at any moment.
_Avoid_: queued (different meaning), throttled.

**Canonical ticket state**:
The durable record of a ticket's current state, held in the ticket's `Status:` line and `## Audit` section, owned exclusively by the Orchestrator.
_Avoid_: current state, ticket status.

## Project quality

**Dark**:
AFK between defined human gates, and opaque (Sub-agents do not communicate directly; all delegation flows through the Orchestrator).
_Avoid_: silent, unmonitored.

## Skill taxonomy

**DSF-runtime skill**:
A skill (`triage`, `refine`, `implement`, `review`, `verify`, `merge`) shipped to upstream projects as part of the Factory bundle.
_Avoid_: agent skill (overloaded).

**DSF-dev skill**:
A skill (the matt-pocock engineering set plus custom additions) used in this repo for developing the Factory itself; never copied to upstream projects.
_Avoid_: meta skill.

**Triage role**:
A five-role bridge from the DSF-dev skill set onto Canonical ticket states (`needs-triage`, `needs-info`, `ready-to-implement`, `awaiting-human-decision`, `wontfix`); a role is never itself a state. The mapping lives in `docs/agents/triage-labels.md`.
_Avoid_: triage label (matt-pocock identity claim), status.

## v0 acceptance criterion

The canonical "DSF works end-to-end" proof is the end-to-end smoke test at
`tests/smoke/` (`npm run smoke`): on a fresh clone of an upstream project that
copies in the DSF bundle, it drives one ticket from `needs-triage` to `done`
through all six Sub-agents and both human gates using canned envelopes, and
must produce a `done` ticket with a complete, valid `## Audit` history. See
`tests/smoke/README.md`.
