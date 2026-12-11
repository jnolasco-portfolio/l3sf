# Local LLM Software Factory

The local-LLM agentic software factory this repo defines; a single-install Engine (the `l3sf` CLI: `L3SF_HOME` + `bin/l3sf.ts` + `lib/` + `lib/engine/langgraph/{prompts,subgraphs}/` + `skills/`) that drives one or more Target repos whose per-target docs surface was written by the vendored `setup-matt-pocock-skills` skill. A human (or another agent) drives tickets with `l3sf` verbs through a canonical state machine from `needs-triage` to `done`.

## Core entities

**Factory**:
The Local LLM Software Factory — under the single-install flow (ADR-0009, revised by ADR-0011 and ADR-0030), the umbrella name for "the Engine pointed at a Target repo". The single-install Engine ships the role prompts, the opencode carrier, the seam services, the runtime skills, and the `l3sf` CLI; the Target repo only carries the per-target docs surface written by the vendored `setup-matt-pocock-skills` skill.
_Avoid_: pipeline, CI system, copy-pasted bundle.

**Harness**:
The single-machine L3SF install: `L3SF_HOME` + `bin/l3sf.ts` + `lib/` + `lib/engine/langgraph/{prompts,subgraphs}/` + `skills/`. `skills/` is the only source of runtime skills; `<L3SF_HOME>/.opencode/skills` is a symlink to it (created by the `postinstall` script) so opencode's project-level walk finds them. The install is the only thing that ships L3SF's implementation files; Targets carry only the per-target docs surface written by the vendored `setup-matt-pocock-skills` skill. The Engine resolves the install root from `bin/l3sf.ts`'s `import.meta.url` once at startup (T07); symlinked installs (e.g. a shared `~/.l3sf` symlink or `npm link`-style setups) resolve cleanly via `realpathSync` (E3).
_Avoid_: bundle, package, distribution.

**Target repo**:
The repository the Engine works against; the `--repo=<path>` argument. Workflow roles run in-process at the per-ticket Workspace path (ticket 12): a `LocalWorkspace` rooted at the Target, or a `WorktreeWorkspace` under `<L3SF_HOME>/.worktrees/<feature>/<NN>/` when `l3sf.config.json` says `workspace.kind: "worktree"`. Subdirectory invocation within a Target's git worktree resolves to the worktree toplevel so `.scratch/` lives at the toplevel (T08).
_Avoid_: project (overloaded), consumer, downstream.

**L3SF_HOME**:
The resolved install root of the Engine, derived from `bin/l3sf.ts`'s `import.meta.url` after `realpathSync` (T07). `L3SF_HOME` is the single anchor the Engine uses for every path that depends on the install's own layout (bundled role-prompt lookup, the workspaces directory, the skills directory). `process.cwd()` retains no role in Engine internals; it survives only as the default value of `--repo` for verbs that accept it. Symlinked installs (E3) and a symlinked `L3SF_HOME` (e.g. `~/.l3sf`) produce the same resolved path as a canonical install.
_Avoid_: project root (overloaded), CWD, install location.

**L3SF Engine**:
The TypeScript runtime this repo ships (`bin/l3sf.ts` + `lib/`) that owns the Canonical state machine, the ticket model, envelope validation, and the audit log. The Engine acts under the actor identity `l3sf-orchestrator`; it is not an AI agent. The Engine reads `L3SF_HOME` once at startup and threads it through every path lookup; `process.cwd()` is only the default value of `--repo` (T07, T08).
_Avoid_: runtime, CLI, orchestrator-as-prompt.

**Orchestrator**:
The identity under which the L3SF Engine changes Canonical ticket state and records audit events. The pre-cut-over opencode primary agent that used to play this role is retired and archived at `agents/l3sf-orchestrator.md (active agent definition)` (ADR-0007).
_Avoid_: coordinator, dispatcher, primary agent.

**Provider**:
The typed `CodingAgent` implementation the Engine's seams run against (`lib/engine/seams/coding-agent.ts`). There is exactly one implementation — `VercelAiSdkCodingAgent` (`lib/engine/langgraph/vercel-ai-sdk-coding-agent.ts`) — and it defers to the Dispatch Primitive rather than driving a model itself. `opencode` is not a Provider (ADR-0011) and is not mentioned in the runtime as one; since ADR-0030 it is the carrier the Dispatch Primitive hands model-loop roles to. OpenCode also survives as the CLI/IDE the human runs `l3sf tui` through.
_Avoid_: model, backend, opencode-as-provider.

**OpenCode carrier**:
The runtime that hosts a model-loop role (ADR-0030; `lib/engine/opencode-carrier.ts`). The Engine builds a throwaway opencode project per dispatch (`/tmp/l3sf-opencode-<role>-<session>`), writes the role's agent definition and a private config into it, starts a private `opencode serve` for that directory, waits until the MCP bridge reports `connected`, then runs `opencode run --server <url> --agent l3sf-<role> --format json --model <route>`. The role reaches the Engine's tools through the bridge, produces its envelope by calling `submit_envelope`, and the bridge validates it against the role's schema and writes it to `L3SF_ENVELOPE_OUT` for the Engine to read back. The carrier owns the step ceiling (`OPENCODE_STEP_CEILING`, written into the per-dispatch permission config) and the harness denial list (`DENIED_BUILTINS`); the Engine keeps the state machine, the audit trail, the envelope schemas, and the pinned checkout.
_Avoid_: provider, worker binary, subprocess carrier (the pre-ADR-0011 carrier).

**Worker (Sub-agent)**:
A workflow role (Triage, Refine, Research, Implement, Review, Verify, Merge, CI). A model-loop role (Triage, Refine, Implement, Review, Verify; Research nested inside Refine) runs on the opencode carrier under the role's bundled prompt (`lib/engine/langgraph/prompts/l3sf-<role>.md`) and its typed tool bindings (`skills/l3sf-<role>/tools-bind.ts`). The deterministic roles (CI, Merge) run as LangGraph subgraphs with no model loop. A Worker proposes a transition via its Dispatch Envelope; it is invoked by the Engine through the Dispatch Primitive and never starts a workflow or changes state on its own.
_Avoid_: helper, agent (overloaded), opencode subagent.

**Coding Agent**:
The typed interface a workflow role drives (`lib/engine/seams/coding-agent.ts`) — a plain TypeScript service with structured `run()` / capability methods, **not** a wrapper around an external coding CLI. The seam is unchanged since ADR-0011; since ADR-0030 its one implementation (`VercelAiSdkCodingAgent`) defers to the Dispatch Primitive, which hands a model-loop role to the opencode carrier. The term deliberately does not name an opencode role.
_Avoid_: opencode agent, worker binary.

**Mirror**:
For non-`local` trackers, the local markdown file in this repo that mirrors a remote issue. For the `Local Markdown` tracker the canonical ticket file IS the mirror (no separation). A mirror lives at `.scratch/<feature>/mirrors/<NN>-<slug>.md` and is the only authoritative surface for state and audit; the remote issue is read-only on intake.
_Avoid_: copy, replica, shadow.

**Scaffold**:
The per-target docs surface written by the vendored `l3sf-setup-matt-pocock-skills` skill (T10): the `## Agent skills` block in `AGENTS.md` (or `CLAUDE.md` if it already exists), and the four `docs/agents/{issue-tracker,triage-labels,domain}.md` files. The Scaffold does NOT copy L3SF's `bin/`, `lib/`, `agents/`, `.opencode/`, or modify `package.json`. The Scaffold is the only L3SF-related surface the Target carries.
_Avoid_: bundle, copy, install.

## Workflow concepts

**Workflow**:
A single ticket's progression through the canonical state machine from `needs-triage` to `done` or `wontfix`.
_Avoid_: pipeline, lifecycle.

**Serialized (workflow)**:
At most one ticket is in active execution across the Factory at any moment.
_Avoid_: queued (different meaning), throttled.

**Transient dispatch failure**:
*A retired concept.* ADR-0010's subprocess retry loop (`TIMEOUT` / `RATE_LIMITED` / no-envelope retries with backoff) died with the subprocess carrier in ADR-0011: `TIMEOUT` is no longer a `DispatchErrorCode`, and the dispatcher no longer retries. Model-level flakiness is owned by the model/replay seams (`lib/ai`), not the dispatcher. The permanent refusal codes remain `SPAWN_FAILED`, `ENVELOPE_EXTRACTION_FAILED`, `ENVELOPE_VALIDATION_FAILED`, `RATE_LIMITED`.
_Avoid_: retryable failure (implies the system retries everything).

**Tool-loop dispatch failure**:
The typed `DispatchError` codes (`lib/engine/dispatch-error.ts`) that name the two terminal tool-loop paths: `TOOL_LOOP_BUDGET_EXHAUSTED` (the step ceiling burned with zero `create_commit` calls, or the planning budget was exceeded) and `ENVELOPE_PARSE_FAILED` (the envelope failed schema validation with no corrective round). The native tool loop is retired (ADR-0030), so the carrier now enforces its own step ceiling and the envelope is validated by the bridge at the tool boundary — `ENVELOPE_PARSE_FAILED` and `ENVELOPE_NOT_SUBMITTED` (a run that ended without calling `submit_envelope`) are the codes the carrier actually raises. The dispatch verb surfaces all of these verbatim in refusals; every other dispatch raise keeps the generic `DISPATCH_FAILED`.
_Avoid_: referring to these as generic dispatch failures in triage notes (the codes exist so the failure family reads off the refusal line).

**Dispatch Envelope**:
The typed, validated JSON document (`lib/engine/envelope.ts`) a workflow role produces: a frame (`operation_id`, `ticket_id`, `agent`, `status`, `proposed_state`, `current_state_observed`, `reason`, artifacts, evidence, `created_at`) plus exactly one kind-discriminated per-role analysis block. On the opencode carrier the role emits it by calling `submit_envelope`; the bridge validates it against the role's schema and the Engine feeds the flattened projection to the decision procedure.
_Avoid_: agent result (retired name), message.

**Envelope repair**:
*A retired concept.* The best-effort JSON repair the Engine applied when an LLM emission's `<agent_result>` content failed direct `JSON.parse` is gone. ADR-0030 made the envelope a tool input: the model produces it by calling `submit_envelope` and the bridge validates it against the role's schema at the call boundary, so a malformed envelope is rejected in the tool result and the model corrects it in its own loop. No repair pass, no `ENVELOPE_MALFORMED_JSON`.
_Avoid_: envelope parsing (implies success), JSON extraction (misses the repair aspect).

**Rate limit detection**:
*A retired concept.* The pattern match against an LLM emission for indicators like "All models exhausted", "rate limited", "on cooldown", or "too many requests" was deleted with the text-extraction path it guarded. On the opencode carrier a throttled run surfaces as a harness error, not as an envelope-extraction verdict. `RATE_LIMITED` survives only as a provider-side `AiError` code (`lib/ai/errors.ts`), not as a `DispatchErrorCode`.
_Avoid_: model exhausted (too specific to openrouter), API error (too vague).

**Dispatch Primitive**:
The Engine's single seam for running a Worker (`lib/engine/dispatch.ts:runAgent`): a role → carrier router. `l3sf dispatch <NN>` renders the bundled role prompt (plus envelope instruction + context block), builds the per-ticket Workspace (ticket 12), and routes the role to its host — the opencode carrier for every model-loop role, a LangGraph subgraph for the deterministic roles (ADR-0030). Unknown roles are refused with `SPAWN_FAILED`. Transition-specific dispatch handlers (`lib/engine/seams/dispatch-t08.ts`, `dispatch-t13.ts`, `dispatch-t17.ts`, `dispatch-t18.ts`, `dispatch-t19.ts`) implement the typed handshake for individual state-machine transitions; the primitive orchestrates their invocation.
_Avoid_: spawn, driver (overloaded with the test replay driver).

**Skill Registry**:
The runtime table (`lib/engine/seams/skill-registry.ts`) the Engine loads runtime skills from at dispatch time. `defineSkill` creates and registers a `Skill<I,O>`; `loadSkill(name)` reads it back; `bindSkillExecutors` swaps each registered skill's stub body for a role-subgraph adapter (`lib/engine/langgraph/skill-executors.ts`). Side-effect registration (`registerRuntimeSkills()`) wires the six runtime skills at import. `registerSkill` refuses duplicates; missing names throw `SkillNotFoundError`.
_Avoid_: skill loader, skill manager.

**LangGraph Subgraph**:
A per-role state graph (`lib/engine/langgraph/subgraphs/<role>.ts`: plan → tools → emit, with retry budget / give-up paths) built at dispatch time and invoked with the rendered prompt. The subgraph's model slot is a Vercel AI SDK language model (resolvable to a replay cassette for tests). Crash replay re-invokes all nodes; a real resume re-enters on the same threadId via `Command({resume})` (ticket 11). Since ADR-0030 only the deterministic roles keep a subgraph — `ci` and `merge` — plus `planner`, a standalone exerciser. The five model-loop roles have no subgraph; they run on the opencode carrier.
_Avoid_: graph (overloaded), workflow (the ticket's state-machine path).

**Vercel AI SDK Agent**:
The model-driving layer under a subgraph (`lib/ai/provider.ts:getModel(role)`): the typed language-model slot that generates a turn and emits the role's envelope. Replay cassettes (`L3SF_REPLAY_ENVELOPE` / `REPLAY_SCRIPT`) stand in for the model in tests and CI. Since ADR-0030 the model-loop roles do not use this layer — the carrier hands the model id to the opencode harness instead — but the seam still resolves the route the carrier passes as `--model` (`lib/engine/opencode-carrier-route.ts`; the same resolution `l3sf route` reports).
_Avoid_: LLM, model provider (overloaded with the retired Provider term).

**Replay Cassette**:
The canned-envelope source (`lib/engine/replay-cassette.ts`) the Engine feeds to a role's subgraph model slot in tests and CI. Activated by `L3SF_REPLAY_ENVELOPE` (inline JSON or file path) and `REPLAY_SCRIPT`; otherwise the live model slot is used. The cassette type is derived by inference from `lib/ai/provider.ts:getModel`'s return type, so this module never names a Vercel AI SDK package directly.
_Avoid_: mock worker, replay harness (legacy; the pre-ADR-0011 subprocess driver).

**Policy Gate**:
The pure per-role permission evaluation (`lib/engine/harness-gate.ts` + `harness-permissions.ts`): given a role's permission block, whether a tool/command is allowed/denied. Enforced by the Engine's policy-checking seams and shipped as `.opencode/plugins/l3sf-gate.ts` into human-facing `l3sf tui` sessions. Since ADR-0011 there is no per-spawn `OPENCODE_CONFIG_CONTENT` — the gate is the only enforcement surface. On the carrier the gate is complemented by the harness's own denial list (`DENIED_BUILTINS` in `lib/engine/opencode-carrier.ts`), which keeps the role from touching the tree except through the bridge.
_Avoid_: permission check (too narrow), ACL.

**Coding Seam**:
The typed surface a workflow role's tools operate against (`lib/engine/seams/`): the `Workspace` (filesystem), `Repository` (git), `ArtifactStore` (evidence), `PolicyGate` (permission evaluation), `Skill Registry` (runtime skill table), and the `CodingAgent` itself. Transition-specific dispatch handlers (`dispatch-t08.ts`, `dispatch-t13.ts`, `dispatch-t17.ts`, `dispatch-t18.ts`, `dispatch-t19.ts`) implement the typed handshake for individual state-machine transitions; GitHub-tracker seams (`github-tracker-comment.ts`, `github-tracker-spec-gate.ts`, `github-tracker-t10.ts`, `implement-github-path.ts`, `refine-github-path.ts`, `repository-gh.ts`) carry the tracker-specific surface for non-local targets. Seams are the only place a role touches the world; the Engine owns the implementations and the policy gate enforces per-role permissions.
_Avoid_: integration boundary, IO layer.

**Workspace**:
The typed working surface a workflow role's tools operate on (`lib/engine/seams/workspace/`): a `LocalWorkspace` rooted at the Target, or (when `l3sf.config.json` says `workspace.kind: "worktree"` with a per-ticket scope) a `WorktreeWorkspace` at `<L3SF_HOME>/.worktrees/<feature>/<NN>/`. The Dispatch Primitive builds it and passes its path as the role's working root (ticket 12) — the carrier's dispatch directory is separate from the workspace.
_Avoid_: cwd, directory (both under-specified).

**Repository**:
The typed git seam over the Target repo (`lib/engine/seams/repository.ts`): branch/commit/worktree operations the roles need, with the policy gate applied. The only way a role touches git.
_Avoid_: git (the CLI, not the seam).

**ArtifactStore**:
The typed seam for reading and writing execution artifacts (`lib/engine/seams/artifact-store.ts`): reviewed/verified/merged records and their evidence, keyed by `artifact_id` with `content_sha256` integrity. Roles record evidence here, and the decision procedure reads it back.
_Avoid_: filesystem, disk.

**Verb**:
One of the Engine's CLI commands (`status`, `pending`, `tickets`, `ticket`, `audit`, `route`, `dispatch`, `answer-gate`, `resume`, `tick`, `drive`, `intake`, `boot-check`, `setup`, `tui`, `run`, `policy`; `bin/l3sf.ts` + `lib/engine/verbs/`). Each verb is read-only (state queries, audit) or a write that validates before transitioning. The router-level `--repo=<path>` flag (T08) is the harness flow's primary target path; the legacy `--cwd=<path>` alias is kept for backward compatibility with the v0 acceptance suite. The retired `scaffold` verb was removed in the ADR-0009 amendment.
_Avoid_: command (overloaded), action.

**TUI Runtime**:
The runtime backing the `tui` verb (`lib/engine/verbs/tui.ts` + `lib/engine/tui-runtime.ts`): spawns `opencode` in the target repo with `OPENCODE_CONFIG_DIR=<L3SF_HOME>/.opencode` so the human-facing session sees the L3SF-runtime skills and the `l3sf-gate` permission plugin. The binary is resolved by `OPENCODE_BIN` first, then `which opencode` on `PATH`. The TUI never writes `.scratch/` or the audit log; the canonical state remains engine-only. Refuses with `not_in_git_repo` when `process.cwd()` is not in a git worktree and `--repo` is omitted.
_Avoid_: tui handler, command runner.

**Canonical ticket state**:
The durable record of a ticket's current state, held in the ticket's `Status:` line and `## Audit` section, owned exclusively by the L3SF Engine. Set on Intake to `needs-triage`, and updated only by the Engine's 13-step decision procedure (`lib/orchestrator-decide.ts`) as the ticket advances through T01–T32.
_Avoid_: current state, ticket status.

**Exact-commit pin**:
The implementation commit SHA the verify path must validate against. Pinned in the ticket's `## Audit` by the last T11 event's reason in the stable shape `[commit: <sha>; spec <v>; acceptance criteria <v>]`. The Orchestrator's step-9h guard (`lib/orchestrator-decide.ts`) refuses any `verification_analysis.commit_sha` that doesn't match this SHA via `implementationCommitFromAudit` (case-insensitive, 7-char-prefix tolerant via `sameCommit`). Anchors the verify path's binding evidence and the merge guards' approval-resolved rule.
_Avoid_: reviewed commit, target commit, HEAD.

**Commit-completeness guard**:
The T11 guard that refuses an implement proposal whose worker tree still carries files the proposed commit does not contain. The classifier (`lib/engine/t11-commit-completeness.ts`) splits the tree's uncommitted paths into **implementation drift** (a tracked modification, or an untracked source file under a subdirectory) and **noise** (dot-segment paths, dependency/build directories); noise wins. The guard's audit row carries `operation_id: "t11-commit-completeness-guard"`. A commit that omits the implementation makes the **exact-commit pin** describe a tree the commit cannot reproduce.
_Avoid_: uncommitted-files check, tree drift check, pre-commit hook.

**Verification artifact**:
The typed envelope slot (`verification_analysis`) emitted by the verify path and recorded against the ticket's T20 audit event. Carries `commit_sha` (the **exact-commit pin**), per-criterion `acceptance_criteria_results[]`, `commands_run[]`, and `environment`. `verificationPassFromAudit` (`lib/merge-analysis.ts`) resolves it back from `## Audit` for the merge guards' `verification_evidence_valid` check.
_Avoid_: review report (different envelope slot), test report.

**Merge guard**:
One of the eight mechanical checks in `MERGE_GUARDS` (`lib/merge-analysis.ts`) the merge path runs against a `ready-to-merge` ticket's `## Audit` trail. Each guard emits a `guard_checks[]` row with `status` (`passed | failed`) and `notes`; `result: "merged"` requires every guard `passed` per `isFullGuardSet` + `allGuardsPassed`. The eight: `target_branch_correct`, `approved_commit_current`, `human_merge_approval_valid`, `review_approval_valid`, `verification_evidence_valid`, `no_unresolved_blocking_findings`, `merge_strategy_authorized`, `branch_protection_satisfied`.
_Avoid_: pre-merge check, gate.

**Evidence-resolved approval**:
The rule that any `_artifact_id` cited via `evidence_refs[]` or carried in an approval envelope (T18 review approval, T20 verification, T26 merge approval) must resolve to a row of the dispatch's produced `output_artifacts[]`. Enforced by `allEvidenceResolved` (`lib/orchestrator-decide.ts`); an approval whose target commit differs from the implementation commit recorded in the last T11 event is refused (spec ID #18). Generalizes the per-role discipline pinned by ticket 25.
_Avoid_: artifact id (overloaded), approval id (overloaded).

**Review finding**:
A single row in `review_analysis.findings[]` emitted by the review path: `finding_id`, `severity` (`blocking | non_blocking | informational`), `dimension` (`standards | spec`), `file`, `location`, `description`, `impact`, `recommendation`. `review_analysis.result: "approved"` requires zero `blocking` findings; any blocking triggers T17 back to `ready-to-implement`.
_Avoid_: review comment (overloaded), lint result.

**Standards axis**:
One of the two evaluation axes the review path scores a diff against. Checks conformance to documented repo standards (`AGENTS.md`, `CONTRIBUTING`, `CODING_STANDARDS`, `docs/adr/`) and the baseline Fowler smell set. Distinct from `Spec axis`, which scores against the ticket's **acceptance criteria**. Reported separately from Spec so one cannot mask the other.
_Avoid_: code quality, lint (overloaded), smell (overloaded).

**Spec axis**:
One of the two evaluation axes the review path scores a diff against. Checks the diff faithfully implements the originating spec — every **acceptance criterion**, the scope boundary, applicable ADRs, and the implementer's `known_limitations`. An implementer limitation that undermines an acceptance criterion is a `blocking` finding, not a pass. Distinct from `Standards axis`, which checks documented-standards conformance.
_Avoid_: acceptance test, requirements coverage.

**Intake**:
The pre-state-machine procedure that adopts a ticket from any configured tracker into the canonical L3SF shape, appends an `intake normalized` audit `note` event (with empty `transition_id`/`from_state`/`to_state` by design — see ADR-0006), and dispatches the Triage role. Intake runs before the ticket enters the canonical state machine; an intake refusal (`intake.audit_heading_missing`, `intake.already_in_flight`, `intake.not_a_l3sf_ticket`) ends the run without a transition. The Triage dispatch funnels through the Dispatch Primitive. The `l3sf run --prompt` verb (T12) drives intake through the same path on a one-shot prompt.
_Avoid_: ingestion, onboarding, sync.

**Intake refusal**:
A refusal emitted by `classifyIntake` when the canonical `## Audit` heading is absent but the body contains an audit-shaped JSON line on an otherwise parseable L3SF ticket (`intake.audit_heading_missing`), when `## Audit` is present and non-empty on an otherwise parseable L3SF ticket (`intake.already_in_flight` — the ticket is mid-workflow), or when the body is not a parseable L3SF ticket (`intake.not_a_l3sf_ticket` — a wayfinder signature, or any unparseable audit-bearing body such as a bare audit-event JSON object). The two recorded reasons are emitted only for bodies `parseTicketContent` accepts, so the runtime can always append to them. Attempted as a `rejection` audit event with no transition; the canonical state is left unchanged. The recording is best-effort: when the refusal body itself is not a parseable L3SF ticket (`intake.not_a_l3sf_ticket`), the write is silently skipped and the refusal is returned to the caller without an audit record (the runtime's only silent-skip). `intake.audit_heading_missing` and `intake.already_in_flight` refusals are recorded — the carrier materialises the `## Audit` heading when absent and appends the `rejection`, preserving any orphan audit-shaped JSON line as body text.
_Avoid_: intake error (overloaded), rejection (overloaded with state-machine rejections).

**Scope boundary**:
The distinction between **current scope** (transitions, states, and invariants the Engine ships and admits today) and **deferred scope** (planned but not yet shipped). Vocabulary introduced by ADR-0029 to disambiguate the overloaded "Phase 1" / "Phase 2". The `TransitionDefinition.scope` flag (formerly `phase1`) encodes this boundary in the type system; `scopeOnly` on `findLegalTransition` / `legalTransitionsFrom` filters to current-scope transitions (currently every definition is `scope: true`, so the filter admits all).
_Avoid_: Phase 1 / Phase 2 (overloaded with the tool loop and roadmap language), version (no version numbers exist).

**Tool phase**:
*A retired concept.* The first request of the two-phase typed tool loop (ADR-0026) — a `ToolLoopAgent` with `tools` + `instructions` and no `output`, so `response_format` was absent and the server compiled a plain chat-completion grammar. ADR-0029 renamed it from "Phase 1"; ADR-0030 then retired the loop itself (`lib/engine/langgraph/typed-tool-loop.ts` is deleted). The name survives only in the historical ADR text. The carrier's equivalent is the role's own tool loop inside the opencode harness, which the Engine does not own.
_Avoid_: Phase 1 (collides with feature scope), planning phase.

**Parse phase**:
*A retired concept.* The second request of the two-phase typed tool loop (ADR-0026) — a `generateText` with `output: Output.object({ schema: <flat per-role arm> })` and no `tools`, so the model emitted a typed envelope parsed in one step. ADR-0029 renamed it from "Phase 2"; ADR-0030 then retired the loop itself. ADR-0012's typed-envelope idea survives in a different shape: the envelope is now a `submit_envelope` **tool input** validated by the bridge at the call boundary, so there is no parse phase and no SDK-level corrective re-parse. The *engine-level* corrective round survives: when the decision layer emits `retry_with_corrective`, the dispatch verb re-dispatches the role once with the corrective prompt appended (`lib/engine/verbs/dispatch.ts`).
_Avoid_: Phase 2 (collides with feature scope), emit phase.

## Refinement concepts

**Research artifact**:
The typed envelope `l3sf-research` returns to `l3sf-refine` via `skill_run` (ADR-0017). Contains four parts: external dependencies (with context7 IDs and API surfaces), codebase anchors (files / modules / patterns in the target repo), implementation recommendations (with optional web source URLs), and ADR-compliance notes (compliant / violation / ambiguous per applicable ADR).
_Avoid_: spec.md, ticket body, research notes (free-form).

**Codebase anchors**:
Files, modules, or patterns in the target repo a ticket touches; one of the four parts of a Research artifact (ADR-0017). Distinct from external dependencies: anchors are local to the repo, dependencies are external libraries / services. Mapped to spec.md `## Codebase Anchors`.
_Avoid_: dependencies (overloaded), modules.

**Testing strategy**:
One of the 18 sections in the durable spec template (ADR-0016): how the feature is tested at each layer (modules covered, fixtures, prior art, test level). Distinct from testable acceptance criteria (which is verifiable behavior); testing strategy is the testing approach.
_Avoid_: test plan, AC (overloaded), testing.

**Research phase**:
The first phase of `l3sf-refine`'s procedure (ADR-0017). Calls `skill_run('l3sf-research')` to produce a Research artifact before the lift step. Default-on; opt-out via ticket frontmatter `**Research: false**`. Runs in-process; no new state.
_Avoid_: research step, pre-flight.

**Source pointer**:
The `**Source:** <parent-spec-path>` field on a `l3sf-to-tickets`-origin ticket (ADR-0018). Tells refine where to lift the 18 sections from at lift time. Parent spec is the single source of truth; ticket body is a navigation index. Triage may read the parent via this field to inform classification.
_Avoid_: source (overloaded), parent link.

**Intent**:
The file `.scratch/<feature>/intent.md` written by `l3sf-to-spec` as the user's interview-derived spec draft (ADR-0020). Read by `l3sf-refine` when auto-invoked from `l3sf-to-spec`; `l3sf-refine` writes the durable `.scratch/<feature>/spec.md` from this draft. The two files coexist: `intent.md` is the user's voice, `spec.md` is the durable, research-augmented, repo-grounded version. The `**Source:**` field on tickets points at `spec.md` (the durable version), not at `intent.md`.
_Avoid_: spec.md (the durable version), draft (overloaded), interview.

**Lift path**:
One of two ways `l3sf-refine`'s lift step acquires the 18 sections for spec.md (ADR-0018): `body-lift` (read from the ticket body's `## Spec` block, for to-spec-origin tickets) or `source-pointer-lift` (read from the `**Source:**` parent spec, for to-tickets-origin tickets). Neither surface present → T07 (`needs-info`).
_Avoid_: lift mode, source path.


**Research provenance**:
The `**Research:**` field on to-tickets-origin tickets (ADR-0018 augmentation). Format: `context7=N queries, web_search=N queries, anchors=N`. Mirrors the changelog provenance string. Surfaces at a glance what the research phase resolved; implementer can glance at the ticket body instead of reading spec.md.

**Resolved libraries**:
The `**Resolved Libraries:**` field on to-tickets-origin tickets (ADR-0018 augmentation). Comma-separated list of `name@version (context7_id)` pairs, carrying at most 5 research-resolved external libraries; libraries with null `context7_id` are omitted. Mirrors the research-resolved list; the full dependency list lives in spec.md `## External Dependencies`.

**Applicable ADRs (per-ticket)**:
The `**Applicable ADRs:**` field on to-tickets-origin tickets (ADR-0018 per-ticket narrowing). Comma-separated list of ADR IDs the slice must honour, narrowed from the feature-wide parent spec's `## Applicable ADRs` via the conservative rule: include every parent ADR by default; exclude only when the slice demonstrably does not touch the constraint's domain. Narrowing rationale lives in the audit trail `note` event with `action: "applicable_adrs"`, not in the ticket body.

**Spec durable checker**:
The interface (`lib/engine/seams/spec-durability.ts`) the T06 fast-forward path uses to decide whether a spec is already what the current dispatch would write. Two adapters implement it: `DiskSpecChecker` reads from `.scratch/<feature>/spec.md` on disk; `GitHubSpecChecker` reads PR-A via three `gh` CLI calls. Both delegate to a pure `validateSpec(content, currentIter)` helper that checks iter match, frontmatter presence, and all 18 template sections. The shared invariant is tested once; adding a new source (GitLab, Bitbucket) requires one new adapter, not a rewrite of the durability check.
_Avoid_: probe, spec probe (the seam was renamed to clarify its purpose).

**dispatch surface factory**:
The module (`lib/engine/dispatch-surface.ts`) that composes the per-call working surface a Sub-agent executes against: workspace (pinned checkout, worktree, or local), artifact store, todo store, external lookup clients (context7, brave search), policy gate, and the `ToolDeps` bag. Three exported functions — `resolveWorkspace`, `buildToolDeps`, `assembleSurface` — give two independent test surfaces: workspace selection can be exercised without constructing clients, and tool dep assembly can be tested with a stubbed workspace. Before commit `e90cebb` these three functions were the 80-line `resolveDispatchSurface` inline in `lib/engine/dispatch.ts`.

**Acceptance criterion**:
One testable behavior a ticket must implement; the contract between refine (spec author) and implement, verify, and review. Written verbatim into `spec.md` `## Testable Acceptance Criteria` with a `_(<tag>)_` provenance marker (ADR-0014): `_(lifted)_`, `_(lifted-from-source)_`, `_(refined)_`, `_(appended)_`, `_(dropped)_`, or `_(researched)_`. Each becomes one row in `verification_analysis.acceptance_criteria_results[]` and is the binding gate the verify path exercises against the **exact-commit pin**.
_Avoid_: AC (overloaded), test case (overloaded), requirement (overloaded), user story.

**Requirement group**:
The `###` subsection of `spec.md` `## Testable Acceptance Criteria` that holds the acceptance criteria serving one requirement (ADR-0031). Headed by the requirement's id — `### FR-1 — CLI add` — so a criterion's owning requirement is the subsection it sits under. The group's **id** is the heading's leading id-shaped run (the leading run of `[A-Za-z0-9_.-]` characters, after markdown emphasis is removed): `FR-1`, `US-2`, `AC-3`. The heading text is the remainder of the line, minus one separator character. A ticket's `- [ ]` checklist is the render of its own group's criteria, not the spec's whole list. A spec whose criteria section has no subsections keeps today's flat shape: one list, no groups.
_Avoid_: group (overloaded), requirement group, slice (overloaded), AC group.

**probeGhPrA**:
The GitHub-path counterpart of `probeLocalSpec` (`lib/engine/seams/spec-probe.ts`). Issues `gh pr list --repo <repo> --search "issue:<NN> in:title" --state all --json number,headRefOid,url --limit 1` to find PR-A; `gh pr view <PR-A> --repo <repo> --json headRefOid` to re-read the head SHA; `gh api repos/<repo>/contents/.scratch/<feature>/spec.md?ref=<headSha>` to fetch the spec file. Conservative: any `gh` failure, missing PR-A, parse failure, or iter mismatch returns `"absent"`.

**SpecProbeResult**:
The discriminated union returned by spec probes: `{ kind: "absent" }` or `{ kind: "durable", spec_path, spec_version, acceptance_criteria_version, iter, elements, spec_content, pr_url?, head_sha? }`. The durable shape carries the raw spec bytes (`spec_content`) so the dispatch can write them to disk without re-fetching.

**l3sf-spec-probe**:
The `agent` value on a T06 envelope produced by a spec-probe fast-forward (as opposed to `agent: "l3sf-refine"` which names a Sub-agent run, including the GH-path fallthrough). `grep "l3sf-spec-probe"` against the audit log finds fast-forwards; `grep "proposeT06FromGhPath"` (or `grep "PR-A opened"`) finds GH-path fallthroughs.

**proposeT06FromGhPath**:
The GitHub-path T06 seam (`lib/engine/seams/refine-github-path.ts:225`). Takes spec file content as input (produced by the Sub-agent), opens PR-A via the seven-step pipeline (`git rev-parse main`, `git checkout -b spec/<NN>-<slug> main`, `git add`, `git commit`, `git push -u`, `gh pr create --base main --head spec/<NN>-<slug>`, `gh issue comment <n>`), and returns the T06 `RefineEnvelope`. Pure-typed: no LLM dependency, tests use a cassette `shellOut`.

**fast-forward**:
The T06 path that skips the Refine Sub-agent when the durable spec is already in place. The spec-probe seam (`probeLocalSpec` / `probeGhPrA`) reads the existing spec; when durable, the dispatch applies T06 directly with a `l3sf-spec-probe` envelope. `regenerateAcceptanceChecklist` still fires.

## Off-engine tooling

**MCP bridge**:
The partial stdio transport bridge at `bin/l3sf-mcp.ts` that exposes a subset of the engine's tool surface to off-engine callers (ADR-0001 ticket 03 + ADR-0028). The bridge advertises exactly the tools in `READ_ONLY_TOOL_NAMES ∪ SPEC_WORKFLOW_TOOL_NAMES`; `STATE_MUTATING_TOOL_NAMES` is deliberately absent. The bridge writes `.scratch/<feature>/spec.md` and per-ticket files off-engine, does not transition engine state, does not append to `## Audit`, and does not relax the precondition guard landed in `f7e72b8`. Wiring is via an `mcp.l3sf` entry in the target repo's `opencode.json`; the entry is written by `l3sf tui` / `l3sf setup` via `ensureL3sfSkillRegistration` / `ensureTargetSkillRegistration` (`lib/engine/verbs/opencode-skill-config.ts`).
_Avoid_: mcp server, partial bridge, off-engine MCP.

**error registry**:
The `lib/mcp/error-registry.ts` module that maps thrown errors to typed MCP tool call results. Each seam error class gets one mapper; the registry is populated at module load time and looked up by `instanceof` at dispatch time. Missing registrations fall through to `InternalError` — the safety net — but the exhaustiveness test in `tests/mcp/error-registry.test.ts` asserts that every expected error has a mapper. Before this module (commit `e90cebb`), the mapping lived as a 125-line if-else chain inside `server.ts` that imported error classes from 7 different seam modules.

**READ_ONLY_TOOL_NAMES**:
The eight MCP tools the bridge advertises that read or run research but do not write or transition state (`lib/mcp/server.ts`): `read_file`, `search_files`, `search_content`, `context7_query`, `web_search`, `list_artifacts`, `read_artifact`, `git_status`. A tool in `TOOL_NAMES` that is in `READ_ONLY_TOOL_NAMES` is reachable; a tool in `STATE_MUTATING_TOOL_NAMES` is not; a tool in `SPEC_WORKFLOW_TOOL_NAMES` is reachable and writes off-engine.
_Avoid_: read tools, mcp read tools.

**STATE_MUTATING_TOOL_NAMES**:
The eleven engine tools the bridge deliberately does NOT advertise (`lib/mcp/server.ts`): `skill_run`, `apply_patch`, `edit_file`, `write_file`, `append_audit`, `create_commit`, `run_tests`, `run_typecheck`, `run_command`, `inspect_git_diff`, `write_todo`. A client that names one by hand gets a typed `ToolNotAvailable` JSON-RPC result; the engine's CI / Implement / Verify subgraphs do NOT run. The set is exported so the opencode.json writer can assert the inverse property — every name in `TOOL_NAMES` that is not in `READ_ONLY_TOOL_NAMES ∪ SPEC_WORKFLOW_TOOL_NAMES` is in this set.
_Avoid_: mutating tools, blocked tools.

**SPEC_WORKFLOW_TOOL_NAMES**:
The two MCP tools the bridge advertises that write spec.md and per-ticket files off-engine (ADR-0028): `l3sf_refine`, `l3sf_to_tickets`. Distinct from `READ_ONLY_TOOL_NAMES` because the tools write, but the writes are deliberately off the canonical state machine — no transition, no audit entry. Tickets written by `l3sf_to_tickets` arrive at `needs-triage` and enter the canonical pipeline via `l3sf intake` unchanged.
_Avoid_: spec-workflow tools, bridge write tools.

**l3sf_refine**:
Off-engine bridge tool (ADR-0028, `lib/spec-workflow/refine.ts`). Reads `.scratch/<feature>/intent.md`, lifts the 18 canonical sections from `SPEC_SECTION_HEADINGS`, runs the research phase (context7 per `external_dependencies` entry, brave_search when `policyGate.allow({ tool: "web_search" })` resolves to allow), and writes `.scratch/<feature>/spec.md` with the 18 sections, the `**Research:**` provenance stamp, the `**Source:**` chain pointer, and a `## Changelog` entry. The written spec parses under `lib/refine-spec.ts:parseRefineSpec` (the same parser the engine's T06 fast-forward uses). Typed errors: `MissingIntent`, `MissingSections`, `BraveSearchUnavailable`.
_Avoid_: refine, l3sf-refine skill (the in-engine skill is distinct; the bridge tool is a parallel surface).

**l3sf_to_tickets**:
Off-engine bridge tool (ADR-0028, `lib/spec-workflow/to-tickets.ts`). Reads `.scratch/<feature>/spec.md`, parses `## Functional Requirements` and `## User Stories`, and writes one L3SF Canonical ticket per item at `.scratch/<feature>/issues/NN-<slug>.md`, numbered from `01` in document order. Each ticket carries `**What to build:**`, `**Source:** <spec.md>`, the research provenance lines, `**Blocked by:** None (can start immediately)`, a `Status: needs-triage` line, the `- [ ]` acceptance-criteria checklist, and an empty `## Audit` anchor. When the spec groups its criteria by requirement (ADR-0031) the ticket also carries an `**Acceptance criteria:** <groupId>` pointer and its checklist is that group's criteria, rendered by the engine's own parser — the bridge and the engine cannot disagree. Re-runs are deterministic (same numbering, same content). Typed error: `SpecNotFound`.
_Avoid_: to-tickets skill (the in-engine skill is distinct; the bridge tool is a parallel surface), bridge slicer.

**off-engine**:
Any invocation path that does not have the l3sf runtime's tool surface available — a generic agent harness, an alternative IDE plugin, a copy-paste distribution per ADR-0001, or any path that does not expose the engine's `skill_run`. The chain skills (`l3sf-to-spec`, `l3sf-refine`, `l3sf-research`, `l3sf-to-tickets`) carry a `## Preconditions` section that names the engine tool they need and a `## Standalone contract` section that documents what they do when the precondition is absent. The MCP bridge is the parallel surface for off-engine callers who want grounded research or spec authoring without re-hosting `skill_run`. The full contract is at `docs/agents/off-engine-skill-contract.md`.
_Avoid_: standalone, copy-paste, ADR-0001 mode.

**precondition guard**:
The Engine's refusal at the precondition boundary (landed in `f7e72b8`) that prevents an off-engine caller from re-implementing the chain skills' auto-chain or the engine's state-machine path. The guard is preserved by the off-engine contract (the four chain skills refuse the auto-chain; the bridge does not advertise `STATE_MUTATING_TOOL_NAMES`) and is regression-pinned by `tests/skills/off-engine-guard.test.ts` and `tests/mcp/server.test.ts` (three-set union property test).
_Avoid_: silent-degradation guard, off-engine guard.

## Project quality

**gated autonomy**:
The engine advances a ticket without human input between the two gates, and every delegation flows through the L3SF Engine rather than worker-to-worker. The work is unattended, not unobserved: each move is an audit event, and two states stop the line for a human.
_Avoid_: dark, lights-out, silent.

## Skill taxonomy

**L3SF-runtime skill**:
A runtime role (`triage`, `refine`, `research`, `implement`, `review`, `verify`, `merge`, `ci`) shipped by the Engine under `skills/l3sf-<role>/`. The runtime roles keep **no** `SKILL.md`: their instructions live in the bundled prompt at `lib/engine/langgraph/prompts/l3sf-<role>.md`, which is the single source of truth, and `skills/l3sf-<role>/` holds only `schemas.ts` (the envelope schema) and `tools-bind.ts` (the tool binding). `tests/prompts/runtime-skills.test.ts` pins that contract. `<L3SF_HOME>/.opencode/skills` is a symlink to `skills/` so opencode's project-level walk finds the chain and helper skills. The Target never carries these skills; the install ships them once.
_Avoid_: agent skill (overloaded).

**L3SF-shipped skill fork**:
A vendored, modified fork of a matt-pocock skill shipped alongside the runtime skills (`l3sf-setup-matt-pocock-skills`, `l3sf-to-spec`, `l3sf-to-tickets`, `l3sf-grilling`, `l3sf-grill-with-docs`, `l3sf-domain-modeling`, `l3sf-caveman-commit`); L3SF-customized in the same way the runtime skills are. Every fork ships a `Provenance:` block; local edits are the source of truth. The `l3sf-setup-matt-pocock-skills` fork is the programmatic carrier the Scaffold verb mirrors.
_Avoid_: upstream skill, L3SF-dev skill.

**L3SF-dev skill**:
A skill used in this repo for developing the Harness itself — the `l3sf-` forks whose upstream names are the upstream matt-pocock engineering skills (`l3sf-grilling`, `l3sf-domain-modeling`, `l3sf-grill-with-docs`, `l3sf-caveman-commit`, `l3sf-to-spec`, `l3sf-to-tickets`) plus L3SF-authored additions (`l3sf-vendor-skill`). Never copied to Targets. Distinct from the **L3SF-runtime skill**, which ships in the Harness and drives a target repo's workflow.
_Avoid_: meta skill.

**Triage role**:
One of the five canonical role names from the upstream matt pocock `triage` skill (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). The role vocabulary is the upstream skill's; L3SF's `TICKET_STATES` is a separate vocabulary for the Orchestrator's canonical state machine. `docs/agents/triage-labels.md` maps each upstream role onto the Canonical state this repo writes — the `**Status:**` line on a tracked issue file under `.scratch/<feature>/issues/` carries a **Canonical state**, never an upstream role string. The Triage Sub-agent proposes exactly three current-scope outcomes: `needs-info`, `ready-to-spec`, `wontfix`.
_Avoid_: triage label (matt-pocock identity claim), status, canonical ticket state.

## v0 acceptance criterion

The canonical "L3SF works end-to-end" proof is the end-to-end smoke test at
`tests/smoke/` (`npm run smoke`): on a fresh `git clone` of an upstream project
that has just had the per-target docs surface written by the vendored
`l3sf-setup-matt-pocock-skills` skill, with L3SF installed once on the factory
machine (`L3SF_HOME`), `l3sf run --prompt` drives one ticket from `needs-triage`
to `done` through all six Workers and both human gates using canned envelopes,
and must produce a `done` ticket with a complete, valid `## Audit` history.
See `tests/smoke/README.md`.
