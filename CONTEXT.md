# Dark Software Factory

The local-LLM agentic software factory this repo defines; a copy-pasted bundle of one TypeScript workflow Engine (the `dsf` CLI: `bin/dsf.ts` + `lib/`), six Worker prompts (`agents/dsf-<role>.md`), and six DSF-runtime skills. A human (or another agent) drives tickets with `dsf` verbs through a canonical state machine from `needs-triage` to `done`.

## Core entities

**Factory**:
The Dark Software Factory itself; the per-project copy-pasted bundle of agents and skills this repo ships.
_Avoid_: pipeline, CI system.

**DSF Engine**:
The TypeScript runtime this repo ships (`bin/dsf.ts` + `lib/`) that owns the Canonical state machine, the ticket model, envelope validation, and the audit log. The Engine acts under the actor identity `dsf-orchestrator`; it is not an AI agent.
_Avoid_: runtime, CLI, orchestrator-as-prompt.

**Orchestrator**:
The identity under which the DSF Engine changes Canonical ticket state and records audit events. The pre-cut-over opencode primary agent that used to play this role is retired and archived at `agents/.retired/dsf-orchestrator.md` (ADR-0007).
_Avoid_: coordinator, dispatcher, primary agent.

**Provider**:
The adapter (behind `lib/engine/providers/`) through which the Engine runs a Worker; `opencode` is the only provider. The Dispatch Primitive asks the provider to spawn `opencode run --agent dsf-<role>` feeding the Dispatch Envelope as stdin and reads the Worker's envelope back.
_Avoid_: model, backend.

**Worker (Sub-agent)**:
An opencode subagent defined by the Factory (Triage, Refine, Implement, Review, Verify, Merge), each shipped as `agents/dsf-<role>.md` backed by its DSF-runtime skill. A Worker is invoked by the Engine through the Dispatch Primitive and never starts a workflow or changes state on its own.
_Avoid_: helper, agent (overloaded).

**Mirror**:
For non-`local` trackers, the local markdown file in this repo that mirrors a remote issue. For the `Local Markdown` tracker the canonical ticket file IS the mirror (no separation). A mirror lives at `.scratch/<feature>/mirrors/<NN>-<slug>.md` and is the only authoritative surface for state and audit; the remote issue is read-only on intake.
_Avoid_: copy, replica, shadow.

## Workflow concepts

**Workflow**:
A single ticket's progression through the canonical state machine from `needs-triage` to `done` or `wontfix`.
_Avoid_: pipeline, lifecycle.

**Serialized (workflow)**:
At most one ticket is in active execution across the Factory at any moment.
_Avoid_: queued (different meaning), throttled.

**Dispatch Envelope**:
The typed, validated JSON document (`lib/engine/envelope.ts`) exchanged with a Worker: a frame (`operation_id`, `ticket_id`, `agent`, `status`, `proposed_state`, `current_state_observed`, `reason`, artifacts, evidence, `created_at`) plus exactly one kind-discriminated per-role analysis block. The Engine validates what a Worker emits and feeds the flattened projection to the decision procedure.
_Avoid_: agent result (retired name), message.

**Dispatch Primitive**:
The Engine's single seam for running a Worker (`lib/engine/dispatch.ts:runAgent`): `dsf dispatch <verb>` hands a Dispatch Envelope to the `opencode` Provider, which runs `opencode run --agent dsf-<role>`, captures the Worker's `<agent_result>` output, extracts and validates the envelope, and returns it to the verb. Every transition a Worker proposes flows through this seam.
_Avoid_: spawn, driver (overloaded with the test replay driver).

**Verb**:
One of the Engine's CLI commands (`status`, `pending`, `tickets`, `ticket`, `audit`, `dispatch`, `answer-gate`, `resume`, `intake`, `boot-check`; `bin/dsf.ts` + `lib/engine/verbs/`). Each verb is read-only (state queries, audit) or a write that validates before transitioning.
_Avoid_: command (overloaded), action.

**Canonical ticket state**:
The durable record of a ticket's current state, held in the ticket's `Status:` line and `## Audit` section, owned exclusively by the DSF Engine. Set on Intake to `needs-triage` (Case B rewrites the existing first non-blank line; Case D prepends the `Status:` line if absent and appends an empty `## Audit` heading), and updated only by the Engine's 13-step decision procedure (`lib/orchestrator-decide.ts`) as the ticket advances through T01–T29.
_Avoid_: current state, ticket status.

**Intake**:
The pre-state-machine procedure that adopts a ticket from any configured tracker into the canonical DSF shape, appends an `intake normalized` audit `note` event (with empty `transition_id`/`from_state`/`to_state` by design — see ADR-0006), and dispatches the Triage Worker. Intake runs before the ticket enters the canonical state machine; an intake refusal (`intake.audit_heading_missing`, `intake.already_in_flight`, `intake.not_a_dsf_ticket`) ends the run without a transition. Implemented by `lib/orchestrator-intake.ts` (pure composition) and `lib/intake-runtime.ts` (disk wiring for `Local Markdown`); the Triage dispatch funnels through the Dispatch Primitive.
_Avoid_: ingestion, onboarding, sync.

**Intake refusal**:
A refusal emitted by `classifyIntake` when the canonical `## Audit` heading is absent but the body contains an audit-shaped JSON line on an otherwise parseable DSF ticket (`intake.audit_heading_missing`), when `## Audit` is present and non-empty on an otherwise parseable DSF ticket (`intake.already_in_flight` — the ticket is mid-workflow), or when the body is not a parseable DSF ticket (`intake.not_a_dsf_ticket` — a wayfinder signature, or any unparseable audit-bearing body such as a bare audit-event JSON object). The two recorded reasons are emitted only for bodies `parseTicketContent` accepts, so the runtime can always append to them. Attempted as a `rejection` audit event with no transition; the canonical state is left unchanged. The recording is best-effort: when the refusal body itself is not a parseable DSF ticket (`intake.not_a_dsf_ticket`), the write is silently skipped and the refusal is returned to the caller without an audit record (the runtime's only silent-skip). `intake.audit_heading_missing` and `intake.already_in_flight` refusals are recorded — the carrier materialises the `## Audit` heading when absent and appends the `rejection`, preserving any orphan audit-shaped JSON line as body text.
_Avoid_: intake error (overloaded), rejection (overloaded with state-machine rejections).

## Project quality

**Dark**:
AFK between defined human gates, and opaque (Workers do not communicate directly; all delegation flows through the DSF Engine).
_Avoid_: silent, unmonitored.

## Skill taxonomy

**DSF-runtime skill**:
A skill (`triage`, `refine`, `implement`, `review`, `verify`, `merge`) shipped to upstream projects as part of the Factory bundle.
_Avoid_: agent skill (overloaded).

**DSF-shipped skill fork**:
A vendored, modified fork of a matt-pocock skill shipped alongside the runtime skills in the bundle (`setup-matt-pocock-skills`, `to-tickets`); DSF-customized in the same way the runtime skills are.
_Avoid_: upstream skill, DSF-dev skill.

**DSF-dev skill**:
A skill (the matt-pocock engineering set plus custom additions) used in this repo for developing the Factory itself; never copied to upstream projects.
_Avoid_: meta skill.

**Triage role**:
One of the five canonical role names from the upstream matt pocock `triage` skill (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). A role is the string written to a `**Status:**` line near the top of a tracked issue file under `.scratch/<feature>/issues/`. The role vocabulary is the upstream skill's; DSF's `TICKET_STATES` is a separate vocabulary for the Orchestrator's canonical state machine and shares no contract with these labels. The reference for this repo is `docs/agents/triage-labels.md`, a config doc for the upstream skill — not DSF code.
_Avoid_: triage label (matt-pocock identity claim), status, canonical ticket state.

## v0 acceptance criterion

The canonical "DSF works end-to-end" proof is the end-to-end smoke test at
`tests/smoke/` (`npm run smoke`): on a fresh clone of an upstream project that
copies in the DSF bundle, it drives one ticket from `needs-triage` to `done`
through all six Workers and both human gates using canned envelopes, and
must produce a `done` ticket with a complete, valid `## Audit` history. See
`tests/smoke/README.md`.

## Resolved Q1–Q8 decisions

The grilling round-1 questions Q1–Q8 (parked in the handoff `/tmp/dsf-handoff-2026-09-17.md`) were resolved in one pass by ticket 09. Each question has a definite answer; this section cross-references ticket 09 for the full reasoning.

- **Q1 (intake is pre-state-machine)** — see ADR-0006 and ticket 09 §"Q1". The ticket enters the state machine at `needs-triage` after intake completes; intake does not record a transition.
- **Q2 (case B/D naming + triage-role reorg)** — keep the single-letter labels; the `triage` DSF-dev skill's five roles and the orchestrator's `classifyIntake` four-case decision are orthogonal surfaces. See ticket 09 §"Q2".
- **Q3 (mirror vocabulary)** — partially resolved by the `Mirror` entry above; the `local`-as-its-own-mirror reading is intentional. See ticket 09 §"Q3".
- **Q4 (`parsePRsFlag` return type)** — keep `boolean | null`; the three-state distinction is meaningful. See ticket 09 §"Q4".
- **Q5 (drift tolerance)** — drift is permanent for Phase 1; ADR-0008 candidate held. See ticket 09 §"Q5".
- **Q6 (parser consolidation)** — consolidate `parseTrackerKind`, `parsePRsFlag`, and `hasValidTrackerTitle` into `lib/tracker-config.ts`. See ticket 09 §"Q6" and ticket 10 (refactor ticket).
- **Q7 (remote-kind wiring timing)** — defer until a real remote-kind workflow exercises the code. See ticket 09 §"Q7".
- **Q8 (seam settled-ness)** — settled; the eight intake seams ship with 19 tests and need no re-cutting. See ticket 09 §"Q8".
