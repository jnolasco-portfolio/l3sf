# 03: Ticket lifecycle + audit emitter + decision procedure

**What to build:** Given a stub `agent_result` envelope, the Orchestrator validates the envelope and the proposed transition against the canonical state machine, then either records a transition (updating the `Status:` line and appending a `## Audit` event with `event_type: transition`) or records a rejection (no `Status:` change, appending a `## Audit` event with `event_type: rejection`). All writes are atomic under a per-ticket `flock`. Results surface via opencode's question tool when interactive context allows.

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] Ticket file format defined: `<feature>/issues/<NN>-<slug>.md` with `Status:` line near the top and `## Audit` section at the bottom (one event per line)
- [ ] `agent_result` envelope schema is parseable and validated (operation_id, ticket_id, agent, status, proposed_state, current_state_observed, reason, output_artifacts, evidence_refs, warnings, errors, created_at)
- [ ] Orchestrator decision procedure implemented as 13 explicit inline steps in the prompt (load state, validate transition ID, validate guards, validate artifacts, validate approvals, check blocking findings, check missing human decisions, confirm no gate bypass, append audit, update state, emit result, etc.)
- [ ] On a valid transition: ticket's `Status:` line updates AND a `## Audit` event with `event_type: transition` is appended atomically
- [ ] On an invalid transition: no `Status:` change AND a `## Audit` event with `event_type: rejection` is appended with reason
- [ ] Audit event schema: event_id, ticket_id, event_type (transition | rejection | note), transition_id, from_state, to_state, actor_type (orchestrator | agent | human | system), actor_id, operation_id, reason, evidence_refs[], timestamp
- [ ] Writes use per-ticket `flock` and `.tmp` + `mv` pattern for atomicity; `Status:` and `## Audit` always stay consistent
- [ ] Orchestrator surfaces decisions via opencode's question tool when interactive context allows
- [ ] Smoke test: a stub `agent_result` drives a ticket through one transition (e.g., `needs-triage` → `needs-info` → `needs-triage`) with audit history intact
- [ ] Unit tests for: legal transition acceptance, illegal transition rejection, missing-evidence rejection, stale-evidence rejection
