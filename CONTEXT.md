# Dark Software Factory

The local-LLM agentic software factory this repo defines; a single-install Harness (the `dsf` CLI: `DSF_HOME` + `bin/dsf.ts` + `lib/` + `agents/dsf-<role>.md` + `.opencode/agents/` + `.opencode/skills/`) that drives one or more Target repos through `dsf scaffold` and `dsf run --prompt`. A human (or another agent) drives tickets with `dsf` verbs through a canonical state machine from `needs-triage` to `done`.

## Core entities

**Factory**:
The Dark Software Factory itself; under the harness flow (ADR-0009) this is "the Harness pointed at a Target repo" — not a per-project copy-pasted bundle. The single-install Harness ships agents, skills, the engine CLI, and the opencode config; the Target repo only carries the per-target docs surface that `dsf scaffold` writes.
_Avoid_: pipeline, CI system, copy-pasted bundle.

**Harness**:
The single-machine DSF install: `DSF_HOME` + `bin/dsf.ts` + `lib/` + `agents/dsf-<role>.md` + `.opencode/agents/` + `.opencode/skills/`. The Harness is the only thing that ships DSF's implementation files; Targets carry only the per-target docs surface that `dsf scaffold` writes (ticket 10). The Engine resolves the Harness from `bin/dsf.ts`'s `import.meta.url` once at startup (T07); symlinked installs (e.g. a shared `~/.dsf` symlink or `npm link`-style setups) resolve cleanly via `realpathSync` (E3).
_Avoid_: bundle, package, distribution.

**Target repo**:
The repository the Harness works against; the `--repo=<path>` argument. The Harness spawns Workers into the Target's working tree but writes no implementation files there (E4). Subdirectory invocation within a Target's git worktree resolves to the worktree toplevel so `.scratch/` lives at the toplevel (T08).
_Avoid_: project (overloaded), consumer, downstream.

**DSF_HOME**:
The resolved install root of the Harness, derived from `bin/dsf.ts`'s `import.meta.url` after `realpathSync` (T07). `DSF_HOME` is the single anchor the Engine uses for every path that depends on the Harness's own layout (role-prompt lookup, opencode config dir, skills directory). `process.cwd()` retains no role in Engine internals; it survives only as the default value of `--repo` for verbs that accept it. Symlinked installs (E3) and a symlinked `DSF_HOME` (e.g. `~/.dsf`) produce the same resolved path as a canonical install.
_Avoid_: project root (overloaded), CWD, install location.

**DSF Engine**:
The TypeScript runtime this repo ships (`bin/dsf.ts` + `lib/`) that owns the Canonical state machine, the ticket model, envelope validation, and the audit log. The Engine acts under the actor identity `dsf-orchestrator`; it is not an AI agent. The Engine reads `DSF_HOME` once at startup and threads it through every path lookup; `process.cwd()` is only the default value of `--repo` (T07, T08).
_Avoid_: runtime, CLI, orchestrator-as-prompt.

**Orchestrator**:
The identity under which the DSF Engine changes Canonical ticket state and records audit events. The pre-cut-over opencode primary agent that used to play this role is retired and archived at `agents/.retired/dsf-orchestrator.md` (ADR-0007).
_Avoid_: coordinator, dispatcher, primary agent.

**Provider**:
The adapter (behind `lib/engine/providers/`) through which the Engine runs a Worker; `opencode` is the only provider. The Dispatch Primitive asks the provider to spawn `opencode run --agent dsf-<role>` feeding the Dispatch Envelope as stdin and reads the Worker's envelope back.
_Avoid_: model, backend.

**Worker (Sub-agent)**:
An opencode subagent defined by the Harness (Triage, Refine, Implement, Review, Verify, Merge), each shipped as `agents/dsf-<role>.md` backed by its DSF-runtime skill. A Worker is invoked by the Engine through the Dispatch Primitive and never starts a workflow or changes state on its own.
_Avoid_: helper, agent (overloaded).

**Mirror**:
For non-`local` trackers, the local markdown file in this repo that mirrors a remote issue. For the `Local Markdown` tracker the canonical ticket file IS the mirror (no separation). A mirror lives at `.scratch/<feature>/mirrors/<NN>-<slug>.md` and is the only authoritative surface for state and audit; the remote issue is read-only on intake.
_Avoid_: copy, replica, shadow.

**Scaffold**:
The per-target docs surface that `dsf scaffold` writes (T10): the `## Agent skills` block in `AGENTS.md` (or `CLAUDE.md` if it already exists), and the four `docs/agents/{issue-tracker,triage-labels,domain}.md` files. The Scaffold does NOT copy DSF's `bin/`, `lib/`, `agents/`, `skills/`, or modify `package.json`. The Scaffold is the only DSF-related surface the Target carries.
_Avoid_: bundle, copy, install.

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
The Engine's single seam for running a Worker (`lib/engine/dispatch.ts:runAgent`): `dsf dispatch <verb>` hands a Dispatch Envelope to the `opencode` Provider, which runs `opencode run --agent dsf-<role>`, captures the Worker's `<agent_result>` output, extracts and validates the envelope, and returns it to the verb. Every transition a Worker proposes flows through this seam. Under the harness flow (T06) the spawn argv carries `--auto` and the spawn env carries `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode`, `OPENCODE_PERMISSION` (inline override flipping `external_directory` and `doom_loop` to `allow`), and `OPENCODE_CONFIG_CONTENT` (carrying the dispatched role's per-role permission block, E2).
_Avoid_: spawn, driver (overloaded with the test replay driver).

**Verb**:
One of the Engine's CLI commands (`status`, `pending`, `tickets`, `ticket`, `audit`, `dispatch`, `answer-gate`, `resume`, `intake`, `boot-check`, `scaffold`, `tui`, `run`; `bin/dsf.ts` + `lib/engine/verbs/`). Each verb is read-only (state queries, audit) or a write that validates before transitioning. The router-level `--repo=<path>` flag (T08) is the harness flow's primary target path; the legacy `--cwd=<path>` alias is kept for backward compatibility with the v0 acceptance suite.
_Avoid_: command (overloaded), action.

**Canonical ticket state**:
The durable record of a ticket's current state, held in the ticket's `Status:` line and `## Audit` section, owned exclusively by the DSF Engine. Set on Intake to `needs-triage` (Case B rewrites the existing first non-blank line; Case D prepends the `Status:` line if absent and appends an empty `## Audit` heading), and updated only by the Engine's 13-step decision procedure (`lib/orchestrator-decide.ts`) as the ticket advances through T01–T29.
_Avoid_: current state, ticket status.

**Intake**:
The pre-state-machine procedure that adopts a ticket from any configured tracker into the canonical DSF shape, appends an `intake normalized` audit `note` event (with empty `transition_id`/`from_state`/`to_state` by design — see ADR-0006), and dispatches the Triage Worker. Intake runs before the ticket enters the canonical state machine; an intake refusal (`intake.audit_heading_missing`, `intake.already_in_flight`, `intake.not_a_dsf_ticket`) ends the run without a transition. Implemented by `lib/orchestrator-intake.ts` (pure composition) and `lib/intake-runtime.ts` (disk wiring for `Local Markdown`); the Triage dispatch funnels through the Dispatch Primitive. The `dsf run --prompt` verb (T12) drives intake through the same path on a Machinist-style one-shot.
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
A skill (`triage`, `refine`, `implement`, `review`, `verify`, `merge`) shipped by the Harness under `<DSF_HOME>/.opencode/skills/` and surfaced to every Worker via `OPENCODE_CONFIG_DIR` (E1). The Target never carries these skills; the Harness ships them once.
_Avoid_: agent skill (overloaded).

**DSF-shipped skill fork**:
A vendored, modified fork of a matt-pocock skill shipped alongside the runtime skills (`setup-matt-pocock-skills`, `to-tickets`); DSF-customized in the same way the runtime skills are. The `setup-matt-pocock-skills` fork is the programmatic carrier the Scaffold verb mirrors.
_Avoid_: upstream skill, DSF-dev skill.

**DSF-dev skill**:
A skill (the matt-pocock engineering set plus custom additions) used in this repo for developing the Harness itself; never copied to Targets.
_Avoid_: meta skill.

**Triage role**:
One of the five canonical role names from the upstream matt pocock `triage` skill (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). A role is the string written to a `**Status:**` line near the top of a tracked issue file under `.scratch/<feature>/issues/`. The role vocabulary is the upstream skill's; DSF's `TICKET_STATES` is a separate vocabulary for the Orchestrator's canonical state machine and shares no contract with these labels. The reference for this repo is `docs/agents/triage-labels.md`, a config doc for the upstream skill — not DSF code.
_Avoid_: triage label (matt-pocock identity claim), status, canonical ticket state.

## v0 acceptance criterion

The canonical "DSF works end-to-end" proof is the end-to-end smoke test at
`tests/smoke/` (`npm run smoke`): on a fresh `git clone` of an upstream project
that has just been scaffolded (`dsf tui --scaffold` against a bare target), with
DSF installed once on the factory machine (`DSF_HOME`), `dsf run --prompt` drives
one ticket from `needs-triage` to `done` through all six Workers and both human
gates using canned envelopes, and must produce a `done` ticket with a complete,
valid `## Audit` history. See `tests/smoke/README.md`.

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
