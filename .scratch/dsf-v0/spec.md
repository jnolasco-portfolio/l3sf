Status: ready-for-agent

# Dark Software Factory v0 — Initial Implementation

## Problem Statement

Developers running local LLMs (100k–128k context windows, single-inference constraints like `llama.cpp --np 1`) have access to matt-pocock-style engineering skills (`triage`, `to-tickets`, `to-spec`, `implement`, `code-review`, etc.), but those skills operate in isolation. There is no canonical state machine, no enforcement of human-gate discipline, no audit trail, and no guard against stale evidence. The result: developers either skip the gates (lose safety), do the gating manually (lose autonomy), or never ship. Each skill invocation also risks burning context on its own scaffolding before doing any real work.

## Solution

A Dark Software Factory (DSF) — a self-contained bundle of one opencode primary agent (the **Orchestrator**) and six **Sub-agents** (Triage, Refine, Implement, Review, Verify, Merge), plus six **DSF-runtime skills**, that drives a ticket through a canonical 12-state **Workflow** from `needs-triage` to `done` with explicit human gates at refinement approval and merge approval. The Orchestrator is the only writer of **Canonical ticket state**. Sub-agents never communicate with each other; all delegation flows through the Orchestrator. Tickets are markdown files in `.scratch/<feature>/`, with `Status:` for state and `## Audit` for the append-only event log. Only one ticket executes at a time. The Orchestrator refuses to run unless matt-pocock scaffolding is already present, and refuses to operate on its own repo. DSF ships by copy-paste into a project's opencode agents/skills directory.

## User Stories

1. As a developer with a local LLM, I want a structured agentic workflow that drives a ticket through defined states, so that I can produce code at production quality without manual coordination overhead.
2. As a DSF user, I want to copy a self-contained bundle of agents and skills into my project's opencode configuration, so that I can adopt DSF without external dependencies or network calls.
3. As a DSF user, I want the Orchestrator to be the opencode primary agent for my project, so that opening the project boots DSF directly with no slash command.
4. As a DSF user, I want all communication between Sub-agents to flow through the Orchestrator, so that the Orchestrator maintains a single canonical view of ticket state.
5. As a DSF user, I want Sub-agents to never communicate with each other directly, so that the system stays auditable and the Orchestrator retains control of the Workflow.
6. As a DSF user, I want tickets to live as markdown files in `.scratch/<feature>/`, so that I can read, diff, and review tickets using normal git tooling.
7. As a DSF user, I want only one ticket to execute at a time across the Factory, so that audit logs stay coherent and resource usage stays predictable on a constrained local LLM.
8. As a developer, I want a Triage Sub-agent that classifies requests, detects duplicates, estimates urgency and impact, and routes to the right workflow entry, so that incoming requests are handled deterministically.
9. As a developer, I want a Refine Sub-agent that produces a durable specification (problem, goals, non-goals, functional and non-functional requirements, acceptance criteria, edge cases, ADRs, open questions), so that implementation has a contract.
10. As a developer, I want explicit human refinement approval as a gate, so that I retain control over the specification before code is written.
11. As a developer, I want an Implement Sub-agent that follows the approved specification, writes tests first, and emits a single commit, so that the implementation is auditable.
12. As a developer, I want a Review Sub-agent that checks the diff against a multi-dimension rubric (correctness, scope, maintainability, design quality, security, data safety, performance, test quality, migration safety, documentation, ADR compliance, observability), so that reviewer bias is bounded by an explicit checklist.
13. As a developer, I want a Verify Sub-agent that runs every acceptance criterion against the exact reviewed commit and produces reproducible evidence (commands, environment, dependency lock hash), so that the specification is verifiably satisfied.
14. As a developer, I want explicit human merge approval as a gate, so that no merge happens without my decision.
15. As a developer, I want a Merge Sub-agent that validates merge guards (target branch, approved commit SHA, valid approval references, no unresolved blocking findings) before merging, so that stale or invalid merges are rejected.
16. As a DSF maintainer, I want every state transition to append an immutable audit event to the ticket file, so that I have an append-only history of what happened and when.
17. As a DSF maintainer, I want the Orchestrator to refuse any transition that lacks a valid transition ID, a current-state match, a reason, an actor, a timestamp, and required evidence, so that the state machine cannot drift.
18. As a DSF maintainer, I want Sub-agent contracts to be defined as structured `agent_result` envelopes (operation_id, ticket_id, agent, status, proposed_state, current_state_observed, reason, output_artifacts, evidence_refs, warnings, errors, created_at), so that Sub-agent output is parseable and validated.
19. As a DSF maintainer, I want Sub-agents to have tight tool allowlists (read-only for Review and Verify, no edit for Triage, edit for Implement and Refine), so that a buggy Sub-agent cannot mutate source it shouldn't touch.
20. As a developer with a constrained 100k–128k context window, I want each Sub-agent's prompt to be lean (role, responsibilities, output schema), with procedural depth loaded via DSF-runtime skills only when the agent runs that phase, so that prompt budget is preserved for actual work.
21. As a DSF maintainer, I want the Orchestrator to refuse to run if the project lacks matt-pocock scaffolding (an `AGENTS.md` with an `## Agent skills` block), so that DSF cannot create circular bootstrap dependencies.
22. As a DSF maintainer, I want a clean separation between DSF-runtime skills (shipped to upstream projects) and DSF-dev skills (used to develop DSF itself), so that "update the ticket" is unambiguous by construction.
23. As a developer, I want to develop DSF using matt's engineering skills (`grill-me`, `triage`, `to-tickets`, `to-spec`, `implement`, `code-review`, `domain-modeling`, etc.) without DSF recursively operating on itself, so that DSF development is a normal matt-style workflow.
24. As a DSF maintainer, I want Phase 1 to ship the main-path state machine (12 states, no `blocked`), so that we have a working Factory before tackling exception paths.
25. As a DSF maintainer, I want `blocked` state, infrastructure-failure transitions, and the full exception matrix deferred to Phase 2, so that Phase 1 ships the happy path first and Phase 2 is purely additive.
26. As a DSF maintainer, I want audit events to be appended under a per-ticket `flock` with atomic write (write to `.tmp` then `mv`), so that no two writers can corrupt a ticket.
27. As a DSF maintainer, I want guard-failure rejections to be recorded as distinct audit events (`event_type: rejection`) and surfaced both to the ticket file and to opencode's question tool, so that failures are never silent.
28. As a developer, I want the Orchestrator to pause in `awaiting-human-decision` rather than make consequential assumptions, so that I never lose a decision.
29. As a DSF maintainer, I want CI to be stubbed inline in Phase 1 (the Orchestrator runs static checks and tests directly), so that we don't depend on an external CI service in Phase 1.
30. As a DSF user, I want DSF to ship as a self-contained folder I copy into `.opencode/agents/` and `.opencode/skills/`, so that adoption is friction-free and there is no install step.
31. As a DSF maintainer, I want the Orchestrator to refuse to operate on its own repo (when CWD's git toplevel resolves to the DSF source repo), so that there is no risk of DSF modifying its own scaffolding.
32. As a developer, I want a Triage Sub-agent that emits a `duplicate_analysis` block (is_duplicate, candidate_ticket_ids, similarity_reason, recommended_action), so that duplicate handling is auditable and explicit.
33. As a developer, I want a Refine Sub-agent that emits an `acceptance_criteria_results` block indexed by criterion ID with `passed | failed | not_run | blocked` status, so that the Verify Sub-agent can validate criteria mechanically.
34. As a developer, I want the Orchestrator's decision procedure to be implemented as 13 explicit steps in its prompt (load state, validate transition ID, validate guards, validate artifacts, validate approval versions, check blocking findings, append audit, update state, emit result, etc.), so that the procedure is auditable as a checklist, not a black box.
35. As a DSF maintainer, I want DSF-runtime skills (`triage`, `refine`, `implement`, `review`, `verify`, `merge`) to be modified copies of matt's corresponding skills where applicable, so that we benefit from matt's procedural depth while owning the state-machine contract.
36. As a DSF maintainer, I want `audit` and `guard-fail` procedures inlined in the Orchestrator's prompt rather than shipped as separate skills, so that they are not redundantly loaded by Sub-agents.
37. As a developer, I want each ticket file's `## Audit` section to record one event per line with a stable schema (event_id, ticket_id, transition_id, from_state, to_state, actor_type, actor_id, operation_id, reason, evidence_refs, timestamp), so that audit logs are diffable across commits.
38. As a DSF maintainer, I want the Orchestrator to validate that every `agent_result.proposed_state` matches a legal transition from `agent_result.current_state_observed`, and to reject the result if it does not, so that Sub-agents cannot propose illegal transitions.
39. As a developer, I want to know that DSF has refused to operate (with a clear reason) when prerequisites are missing, rather than silently degrading into an unsafe mode.
40. As a DSF maintainer, I want Phase 1 to ship a working end-to-end happy path (one ticket from `needs-triage` to `done`) demonstrable on a fresh project, so that v0 is provably functional before any extension work begins.

## Implementation Decisions

1. **Bundle layout** — DSF ships as two top-level folders under a single bundle root:
   - `agents/` — markdown files defining the seven DSF agents.
   - `skills/` — subfolders, one per DSF-runtime skill, each with a `SKILL.md`.
   These are designed to be copied into a project's `.opencode/agents/` and `.opencode/skills/` directories.

2. **Agent file naming** — Source files in the DSF repo use the prefix `dsf-` for clarity in multi-agent contexts: `agents/dsf-orchestrator.md`, `agents/dsf-triage.md`, `agents/dsf-refine.md`, `agents/dsf-implement.md`, `agents/dsf-review.md`, `agents/dsf-verify.md`, `agents/dsf-merge.md`. Downstream users may rename during copy-paste if they prefer shorter names.

3. **Phase 1 state machine** — Twelve states, no `blocked`:
   - `needs-triage`, `needs-info`, `ready-to-spec`, `spec-awaiting-human`, `ready-to-implement`, `ready-for-ci`, `ready-for-review`, `ready-for-verify`, `awaiting-human-decision`, `ready-to-merge`, `done`, `wontfix`.

4. **Sub-agent roster** — Six Sub-agents in Phase 1: Triage, Refine, Implement, Review, Verify, Merge. Plus one primary agent, the Orchestrator. Total: seven agents.

5. **DSF-runtime skill roster** — Six skills, each a modified copy of the corresponding matt skill where applicable:
   - `triage` (from matt's `triage`)
   - `refine` (from matt's `idea-spec` / `user-story-spec` distilled)
   - `implement` (from matt's `implement` / `tdd`)
   - `review` (from matt's `code-review`)
   - `verify` (from matt's `implement-spec` / `api-testing`)
   - `merge` (new; merge-guard validation procedure).
   `audit` and `guard-fail` are NOT shipped as skills; they are inlined in the Orchestrator's prompt.

6. **DSF-dev vs DSF-runtime skill separation** — DSF-runtime skills (six above) ship to upstream projects. DSF-dev skills (matt's full set plus custom additions for DSF development) live in this repo's `.opencode/skills/`, used for developing DSF itself, never copied upstream.

7. **Opencode primary agent model** — `agents/dsf-orchestrator.md` is configured as the opencode primary agent in each project that adopts DSF (via `.opencode/config.json` or equivalent). Opening the project boots DSF directly.

8. **DSF-dev symlink** — Inside this DSF repo, `.opencode/agents/dsf-orchestrator.md` is a `ln -s` symlink to `agents/dsf-orchestrator.md`, so that edits to the Orchestrator file are immediately picked up by opencode when run against this repo for DSF development.

9. **Distribution model** — Manual copy-paste. DSF ships as a self-contained folder; users copy `agents/` and `skills/` into their project's opencode configuration. No install script, no submodule, no symlink required for end users. Versioning is manual; downstream projects accumulate DSF-version drift unless they re-copy on each DSF release.

10. **Ticket storage** — One ticket per markdown file at `.scratch/<feature>/issues/<NN>-<slug>.md`, numbered from `01`. State held in a `Status:` line near the top. Audit history held in a `## Audit` section.

11. **Atomic ticket update** — Per-ticket `flock` enforces single-writer discipline. Within the lock, the Orchestrator reads the full file, builds the new state, writes to `<ticket>.md.tmp`, then `mv` to `<ticket>.md`. The `Status:` line and `## Audit` section stay consistent.

12. **Per-ticket serialization** — At most one ticket is in active execution across the Factory at any moment. The Orchestrator enforces this as a global mutex over ticket files.

13. **Sub-agent contract** — Each Sub-agent invocation produces a structured `agent_result` envelope with these fields:
    - `operation_id` (unique per invocation)
    - `ticket_id`
    - `agent` (which Sub-agent)
    - `status` (`succeeded | needs_info | blocked | failed | human_decision_required`)
    - `proposed_state` (optional state transition proposal)
    - `current_state_observed`
    - `reason`
    - `output_artifacts[]` (typed artifacts: specification, acceptance-criteria, diff, commit, test-report, build-log, review, approval, verification, merge-record)
    - `evidence_refs[]`
    - `warnings[]`, `errors[]`
    - `created_at`
    The Orchestrator validates the envelope before recording any transition.

14. **Orchestrator decision procedure** — Implemented as 13 explicit steps inlined in the Orchestrator's prompt:
    1. Load current canonical ticket state.
    2. Load proposed transition and transition ID.
    3. Confirm `From State` matches current state.
    4. Validate transition guards.
    5. Validate required artifacts and evidence.
    6. Confirm approvals apply to current specification, acceptance criteria, and commit.
    7. Confirm no unresolved blocking findings.
    8. Confirm no required human decision is missing.
    9. Confirm the transition does not bypass a workflow gate.
    10. Append the transition to the audit log.
    11. Update the canonical state.
    12. Emit the updated state and transition evidence.
    13. On validation failure, leave state unchanged and record rejection reason.
    Each step is a small explicit check; failure at any step produces a `rejection` audit event.

15. **Tool allowlists (exhaustive-deny)** — Each Sub-agent has an explicit tool list:
    - Triage: `read`, `glob`, `grep` (no `edit`, no `write`, no `bash`).
    - Refine: `read`, `write` (spec files only), `glob`, `grep`.
    - Implement: `read`, `write`, `edit`, `bash`, `glob`, `grep`.
    - Review: `read`, `glob`, `grep` (read-only).
    - Verify: `read`, `bash`, `glob`, `grep` (no `edit`).
    - Merge: `read`, `bash`, `glob`, `grep` (no source `edit`; only git merge operations).
    - Orchestrator: full toolset plus dispatch helpers.
    Exact tool names depend on the opencode version's frontmatter schema; this list is to be reconciled with the schema during implementation.

16. **Prerequisite check** — The Orchestrator resolves the project's git toplevel and refuses to run if `<toplevel>/AGENTS.md` lacks an `## Agent skills` block. This eliminates the chicken-and-egg bootstrap problem by routing scaffolding-creation to matt's `setup-matt-pocock-skills`.

17. **Self-hosting refusal** — If CWD's git toplevel resolves to the DSF source repo itself, the Orchestrator emits a clear refusal message ("DSF dev should use matt's skills directly, not DSF") and exits without operating.

18. **Guard-failure error contract** — Orchestrator refusals produce a structured audit event with `event_type: rejection` (distinct from `transition`). The Orchestrator surfaces failures via two channels: (a) durable record in the ticket file's `## Audit` section, (b) opencode's question tool when interactive context allows. No silent failures.

19. **Audit event schema** — One line per event in the ticket's `## Audit` section:
    - `event_id`, `ticket_id`, `event_type` (`transition | rejection | note`), `transition_id`, `from_state`, `to_state`, `actor_type` (`orchestrator | agent | human | system`), `actor_id`, `operation_id`, `reason`, `evidence_refs[]`, `timestamp`.

20. **CI stubbing (Phase 1)** — The Orchestrator runs static checks and tests inline (via `bash`) rather than dispatching to an external CI service. CI System appears in the state machine diagram but is collapsed into the Orchestrator for Phase 1.

21. **Human gates** — Two explicit human-decision points in the Workflow:
    - **Refinement approval gate** — Transition `T08`: `spec-awaiting-human` → `ready-to-implement` requires explicit human approval referencing the exact specification version and acceptance-criteria version.
    - **Merge approval gate** — Transition `T26`: `awaiting-human-decision` → `ready-to-merge` requires explicit human approval referencing the exact implementation commit SHA and review/verification artifact IDs.
    The Orchestrator never infers human approval from silence, comments without an explicit decision, or agent recommendations.

22. **Duplicate handling** — The Triage Sub-agent emits a `duplicate_analysis` block (`is_duplicate`, `candidate_ticket_ids`, `similarity_reason`, `recommended_action`). The Triage Sub-agent may not close a ticket as a duplicate without recording the related ticket and rationale.

23. **Review findings** — The Review Sub-agent emits `review_finding` records with `finding_id`, `severity` (`blocking | non_blocking | informational`), `file`, `location`, `description`, `impact`, `recommendation`. A review may approve only when no blocking findings remain.

24. **Verification evidence** — The Verify Sub-agent emits a `verification` block including `commit_sha`, `acceptance_criteria_results[]` (per criterion: `status`, `evidence_refs`, `notes`), `commands_run[]`, `environment` (operating_system, runtime_versions, dependency_lock_hash), and `result` (`passed | failed | blocked`). Verification cannot pass if any required acceptance criterion is failed, unverified, or blocked.

25. **Phase 2 deferred (out of scope for this spec)** — `blocked` state and its persistence schema; infrastructure-failure transitions (T15, T22, T30); the full exception matrix (T31, T32); versioning and approval validity rules; append-only audit log enforcement at the FS level; blocked-state resume mechanism; external CI integration.

## Testing Decisions

**Test seams** — Three seams are proposed, listed from highest to lowest:

1. **Highest seam (preferred): ticket file as input/output artifact.** End-to-end test: boot the Orchestrator, submit a request, observe the ticket file as it flows through states. Validate the `Status:` line and `## Audit` history at each transition. This is the unit of correctness for DSF — everything else is implementation detail.

2. **Mid seam: Orchestrator decision procedure as a pure function.** Given (current_state, proposed_transition, evidence, approval_refs) → accept or reject. Test as a unit with mocked Sub-agent results. This seam isolates the state-machine logic from the LLM-sampling noise and is the primary target for v0 unit tests.

3. **Low seam: Sub-agent `agent_result` envelope validation.** Each Sub-agent's output contract is parseable as YAML/JSON and validatable against a schema. Test that valid envelopes are accepted, invalid ones (missing fields, wrong types, illegal proposed_state) are rejected. This seam isolates Sub-agent contract compliance from prompt wording.

**What makes a good test for DSF** — Only test external behavior:
- Ticket state transitions are correct (current state, proposed state, audit event written).
- Audit events are appended under correct schema (`event_type`, fields populated).
- Human gates fire at the right transitions and refuse without explicit approval.
- Guard-failure rejections produce `event_type: rejection` events with reasons.
- Self-hosting refusal fires when CWD is the DSF repo.
- Prerequisite refusal fires when `AGENTS.md` lacks the scaffold block.

**What NOT to test** — Internal prompt wording, LLM sampling, exact phrasing of reasons, or any property that depends on the specific LLM being used. DSF tests should pass identically on any local LLM that satisfies the contract.

**Modules to test**:
- Orchestrator decision procedure (pure function).
- `agent_result` schema validation (one per Sub-agent).
- Ticket file lifecycle (state transitions, audit append, atomic write).
- Self-hosting and prerequisite refusal guards.

**Prior art** — This repo has no existing tests; DSF is the first project. The testing conventions established here are the prior art for future DSF-dev work.

**Integration test (smoke)** — A "happy path" end-to-end test that drives a single ticket from `needs-triage` to `done` on a fresh project. This is the v0 acceptance criterion. Implementation may use a stub LLM or canned Sub-agent responses to keep the test deterministic.

## Out of Scope

- `blocked` state and its persistence schema (Phase 2).
- Full exception matrix (T31, T32) and infrastructure-failure transitions (T15, T22, T30) (Phase 2).
- External CI system integration (Phase 1 stubs CI inline; external CI is Phase 2).
- Multi-ticket parallel execution (per-ticket serialization is Phase 1).
- Cross-project orchestration (DSF operates on one project at a time).
- Network-dependent operations (DSF must work offline on a local LLM).
- Recursive DSF-on-DSF (the Orchestrator refuses to operate on its own repo).
- Versioning and approval validity rules (Phase 2).
- Append-only audit log enforcement at the FS level (Phase 2).
- Automated DSF update / upgrade mechanism in upstream projects (manual copy-paste only).
- Migration tooling for existing matt-only projects (DSF assumes matt scaffold is already present).
- DSF-side deduplication, prioritization, or scheduling beyond what the Triage Sub-agent emits inline.
- Persistent cross-session LLM context (DSF assumes each Sub-agent invocation is fresh).
- A graphical UI for ticket inspection (markdown + `cat` / `git diff` is the UI in Phase 1).

## Further Notes

- **Conversational input artifact** — `spec-draft.md` at the repo root is conversational scaffolding from the grilling session, not source-of-truth. This spec supersedes it. Recommendation: move `spec-draft.md` to `.scratch/conversational/` or delete it once DSF v0 is merged.
- **First durable artifacts to author during implementation** — In order:
  1. `CONTEXT.md` at the repo root with the nine glossary entries (`Dark`, `Factory`, `Orchestrator`, `Sub-agent`, `Workflow`, `Serialized`, `Canonical ticket state`, `DSF-runtime skill`, `DSF-dev skill`).
  2. `docs/adr/0001-distribution-copy-paste.md`, `0002-orchestrator-as-primary-agent.md`, `0003-per-ticket-serialization.md`, `0004-git-policy-tracked-specs-gitignored-state.md`, `0005-phase-1-main-path-only.md` — capturing the architecturally significant decisions above.
  3. The agent files (`agents/dsf-orchestrator.md` and the six Sub-agent files) and the six DSF-runtime skill folders.
  4. Tickets cut from this spec via matt's `to-tickets`, run via matt's `implement`.
- **Opencode version** — Frontmatter schema details (e.g. whether `mode: primary` exists, exact tool names) are to be reconciled with the actual opencode version in use during implementation. The to-spec skill noted this is a verification task deferred to the spec-authoring / implementation phase.
- **Phase 2 pointer** — The deferred Phase 2 work is captured in `spec-draft.md` (T15, T22, T30, T31, T32, blocked-state persistence, versioning, append-only enforcement). Do not implement Phase 2 as part of v0.
- **Context budget** — Each Sub-agent prompt must remain under ~80 lines of static content (role + responsibilities + output schema). Procedural depth belongs in DSF-runtime skills loaded on demand. The Orchestrator's prompt may be larger (state-machine table + decision procedure) but should not exceed the local LLM's effective working context.
- **No CLAUDE.md exists in this repo** — `AGENTS.md` is the canonical agent-instructions file, per matt's convention.
