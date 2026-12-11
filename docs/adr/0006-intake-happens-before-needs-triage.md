---
status: accepted
---

# Intake happens before `needs-triage`

The canonical ticket state machine in `lib/state-machine.ts` lists `needs-triage` as the entry state, but a ticket cannot enter the state machine at all until intake has adopted it from its configured tracker — fetched its body, normalised its shape, written the mirror, and appended an `intake normalized` audit `note` event. Intake is therefore a pre-state-machine procedure: it owns the transition from "the user submitted a request" to "the Orchestrator can run the 13-step decision procedure against an `agent_result`".

**Considered options:**

- *Mint a ticket body inside intake* — rejected: the original prompt redesign saw this as a leak of authorship (who wrote this body? the user or the Orchestrator?) and as a duplicate of the user's source-of-truth on remote trackers.
- *Make `needs-triage` the pre-state* and treat intake as a transition into it — rejected: `needs-triage` is already a state the state machine accepts (T01/T02/T03 are all legal from it), and treating "I have not yet adopted the ticket" as a state conflates "I do not have the ticket" with "I have the ticket and have not triaged it". The runtime carrier would have to refuse every transition out of `needs-triage` until intake completed, which adds a guard that the state machine is not designed to express.
- *Intake as a separate pre-state-machine procedure with its own audit-event shape* — chosen: the audit `note` event has empty `transition_id`/`from_state`/`to_state` by design (`lib/orchestrator-intake.ts:intakeAuditEvent`), `validateAuditEvent` permits the empty-string spelling (`lib/audit-log.ts:isStringOrEmpty`), and the orchestrator prompt's "On a request" step 1 runs intake before step 2's `agent_result` validation.

**Consequences:**

- The Orchestrator's "On boot" step is unchanged — refusals still happen at boot, before any intake runs.
- The Orchestrator's "On a request" step 1 is intake, and an intake refusal (`intake.audit_heading_missing`, `intake.already_in_flight`, `intake.not_a_l3sf_ticket`) ends the run without a transition and without dispatching Triage. The user sees the refusal reason verbatim.
- `docs/spec.md` §"Audit Log Requirements" states that `audit_event.from_state`/`to_state` are populated for every audit event except `note` events emitted before the first transition — specifically intake `intake normalized` events. This ADR is the canonical home for that exception — future readers who wonder why intake events have empty transition fields should land here. The spec reconciliation that produced this wording is recorded in ticket 06 row 17.
- Deferred-scope work that adds the `blocked`-state persistence YAML (per `docs/spec.md` §"Blocked-State Persistence") must decide whether intake ever emits a `rejection` event that gates the state machine, or whether intake refusals remain strictly outside the state machine. ADR recommends the latter — intake refusals are pre-state-machine and stay that way.
- This decision does NOT bind Q1 (whether dispatch sequences are themselves `Workflow`s); intake is the entry to the ticket's Workflow, not a Workflow of its own.
