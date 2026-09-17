# 03: Ticket lifecycle + audit emitter + decision procedure

**What to build:** Given a stub `agent_result` envelope, the Orchestrator validates the envelope and the proposed transition against the canonical state machine, then either records a transition (updating the `Status:` line and appending a `## Audit` event with `event_type: transition`) or records a rejection (no `Status:` change, appending a `## Audit` event with `event_type: rejection`). All writes are atomic under a per-ticket `flock`. Results surface via opencode's question tool when interactive context allows.

**Blocked by:** 02

**Status:** ready-for-agent

- [x] Ticket file format defined: `<feature>/issues/<NN>-<slug>.md` with `Status:` line near the top and `## Audit` section at the bottom (one event per line)
- [x] `agent_result` envelope schema is parseable and validated (operation_id, ticket_id, agent, status, proposed_state, current_state_observed, reason, output_artifacts, evidence_refs, warnings, errors, created_at)
- [x] Orchestrator decision procedure implemented as 13 explicit inline steps in the prompt (load state, validate transition ID, validate guards, validate artifacts, validate approvals, check blocking findings, check missing human decisions, confirm no gate bypass, append audit, update state, emit result, etc.)
- [x] On a valid transition: ticket's `Status:` line updates AND a `## Audit` event with `event_type: transition` is appended atomically
- [x] On an invalid transition: no `Status:` change AND a `## Audit` event with `event_type: rejection` is appended with reason
- [x] Audit event schema: event_id, ticket_id, event_type (transition | rejection | note), transition_id, from_state, to_state, actor_type (orchestrator | agent | human | system), actor_id, operation_id, reason, evidence_refs[], timestamp
- [x] Writes use per-ticket `flock` and `.tmp` + `mv` pattern for atomicity; `Status:` and `## Audit` always stay consistent
- [x] Orchestrator surfaces decisions via opencode's question tool when interactive context allows
- [x] Smoke test: a stub `agent_result` drives a ticket through one transition (e.g., `needs-triage` → `needs-info` → `needs-triage`) with audit history intact
- [x] Unit tests for: legal transition acceptance, illegal transition rejection, missing-evidence rejection, stale-evidence rejection

## Implementation summary

- `lib/state-machine.ts` — the canonical 13-state, 30-transition data model. Phase 1 excludes all transitions to/from `blocked` (T04, T15, T22, T30; T31/T32 deferred).
- `lib/agent-result.ts` — the `agent_result` envelope schema and validator.
- `lib/audit-log.ts` — the audit-event schema and NDJSON serializers/parsers. One JSON object per line in the `## Audit` section.
- `lib/ticket-file.ts` — `readTicket`, `writeTicketAtomically`, `withTicketLock` (O_EXCL lockfile + `fs.rename` for atomicity).
- `lib/orchestrator-decide.ts` — the 13-step decision procedure as a pure function. Returns either a `transition` decision (with new draft + audit event) or a `rejection` decision (with audit event, state unchanged).
- `agents/dsf-orchestrator.md` — the Orchestrator's prompt inlines the 13-step procedure and references the `lib/` modules for the runtime implementation.

## Test layout

- `tests/state-machine.test.ts` — 24 tests: states, transitions, Phase 1 boundary, helper functions.
- `tests/audit-log.test.ts` — 18 tests: schema validation, parse/serialize round-trip, malformed-line handling.
- `tests/agent-result.test.ts` — 15 tests: envelope validation, all 11 fields.
- `tests/ticket-file.test.ts` — 20 tests: parse, atomic write, flock serialization, concurrent append.
- `tests/orchestrator-decide.test.ts` — 25 tests: legal/illegal/missing-evidence/stale-evidence cases + policy table.
- `tests/ticket-lifecycle-smoke.test.ts` — 3 smoke tests: `needs-triage → needs-info → needs-triage`, rejection-leaves-state-unchanged, stale-observation.

Total: 128 tests, all passing.