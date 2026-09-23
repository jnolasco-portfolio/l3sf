Status: ready-for-agent

# Vercel AI SDK + LangGraph dispatch primitive; OpenCode as human CLI

## Problem Statement

DSF's dispatch primitive (`lib/engine/dispatch.ts`) invokes every Worker
through a single `opencode run --agent dsf-<role> --prompt <rendered>`
subprocess. Each Worker is, in turn, an opencode subagent that reads its
own markdown prompt, calls an LLM, optionally invokes tools, and emits a
structured `<agent_result>{...}</agent_result>` envelope on stdout which
the Engine validates and feeds into the 13-step decision procedure. This
is the carrier that ADR-0007 (engine-inversion) and ADR-0008 (dispatch
envelope) put in place to take state authority out of an LLM process.

The current carrier is now the bottleneck for three things we want next:

1. **Per-Worker retry / repair loops with feedback.** Today, every
   envelope-validation failure, malformed `<agent_result>` block, or
   timeout records a `rejection` audit event and exits. The Engine does
   not ask the same Worker to try again with the validation errors in
   context — only the human re-runs `dsf dispatch <NN>`. The promised
   follow-on in engine-inversion spec §14 ("Future ADR-0009 may add a
   single retry on validation failure") has never landed.
2. **Checkpointed resumption across process restarts.** Today, a Worker
   invocation is one subprocess from prompt to envelope. There is no
   mid-run checkpoint: a crashed invocation leaves the audit log with a
   `rejection` and the human re-dispatches.
3. **Adding a second LLM backend (codex, claude-code, native SDK).**
   Today, switching backends means editing `agents/dsf-<role>.md` and
   fighting opencode's subagent mechanism — the seam is opencode-shaped,
   not framework-shaped.

The user wants to swap the per-Worker opencode subprocess for a
**LangGraph.js subgraph** driven by **Vercel AI SDK**, keeping the Engine
as the authoritative owner of state, audit log, and human gates.
OpenCode becomes a **human-facing CLI/IDE** for the factory — the way a
human inspects progress, runs `dsf pending`, opens a ticket, and answers
gates — but plays **no role in the workflow runtime**.

## Solution

Replace `lib/engine/dispatch.ts`'s `runAgent` body with a LangGraph
subgraph per role. The Engine's external contract — the `runAgent({role,
prompt, promptArgs}) → Envelope` signature, the `DispatchEnvelope` Zod
schema, the `## Audit` contract, the CLI verbs, and the human-gate
contract — does not change. The external-contract tests were *migrated*
(not kept byte-identical): `dispatch.test.ts`, `dispatch-harness.test.ts`,
`spawn.test.ts`, and `opencode.test.ts` were rewritten or folded into the
subgraph-driven suite so the same CLI-seam behaviour is asserted through
the new path (recorded in ADR-0011 consequence (d)); a remediation review
(AADR-fix, 2026-09) re-audited the migration for dropped assertions.

Layered top-to-bottom (strictly downward dependencies):

1. **CLI / verbs** — `bin/dsf.ts`, `lib/engine/router.ts`,
   `lib/engine/verbs/*`. Unchanged.
2. **Engine + dispatch primitive** — `lib/engine/dispatch.ts` now builds
   the right subgraph from `roleForState(state)`, invokes it, and
   returns the same `Envelope`. `spawn.ts`, `envelope.ts`, the
   per-verb handlers, and the 13-step procedure are unchanged.
3. **LangGraph subgraphs** — one per role (`triage`, `refine`,
   `implement`, `ci`, `review`, `verify`, `merge`). Skeleton:
   `plan → tool-loop → repair → emit`. Three deterministic roles
   (`ci`, `merge`, and a future `scaffold`) are tiny subgraphs with **no
   LLM call**.
4. **Vercel AI SDK** — `generateText`, `streamText`, `ToolLoopAgent`,
   structured output (Zod), `tools[]`. Lives inside each subgraph node.
5. **Plain TS services** — `Skill<I,O>`, `Workspace`, `Repository`,
   `SkillRegistry`, `ArtifactStore`, `PolicyGate`, `AuditEvent`. These
   own every filesystem and git operation and back the typed tools.
6. **OpenCode (off the runtime path)** — a human's CLI/IDE. Reads
   tickets, runs `dsf <verb>`, answers gates via `dsf answer-gate`. No
   Engine code path references opencode after the migration.

Decisions locked in:

- **Top-level graph scope**: Engine stays top-level. LangGraph lives
  inside the dispatch primitive (one subgraph per role). ADR-0007 and the
  replay harness are preserved.
- **Checkpoint backend**: Sqlite at `<DSF_HOME>/.runs/runs.db` via
  LangGraph `SqliteSaver`. New dep: `better-sqlite3`.
- **OpenCode scope**: human-facing only. `lib/engine/providers/opencode.ts`
  is **deleted**. The harness no longer requires `opencode` on `PATH`
  for the workflow runtime. `OPENCODE_CONFIG_DIR` /
  `OPENCODE_PERMISSION` / `OPENCODE_CONFIG_CONTENT` env injection in
  dispatch is **removed**.
- **Tool surface**: tools live in `lib/engine/seams/tools/` (single
  source of truth). Wrapped with the Vercel AI SDK `tool()` helper and
  bound to each subgraph's `ToolLoopAgent`. **No agent ever gets
  unrestricted shell access.**
- **Inline CI**: deterministic subgraph, no LLM call. The recipe in
  `lib/ci-runner.ts` runs verbatim; classification via
  `lib/ci-classification.ts`; emits the `ci_analysis` envelope.
- **Concurrency**: stays serialized per ADR-0003 (one ticket at a time).
  Sqlite gives headroom for Phase 2.
- **Feature slug**: `.scratch/vercel-langgraph/` (this directory).

## User Stories

### Architecture and seams

1. As a DSF maintainer, I want the dispatch primitive's external signature to remain `runAgent({ role, prompt, promptArgs }) → Envelope`, so that every verb, test, and replay driver keeps working unchanged.
2. As a DSF maintainer, I want the `DispatchEnvelope` Zod schema to remain the single boundary type between the LLM runtime and the Engine, so that the Engine never imports LangGraph or Vercel AI SDK.
3. As a DSF maintainer, I want framework-independent interfaces — `Skill<I,O>`, `Workspace`, `Repository`, `ArtifactStore`, `PolicyGate` — to live under `lib/engine/seams/`, so that the concrete implementations can swap without rippling.
4. As a DSF maintainer, I want one Vercel-AI-SDK-backed `CodingAgent` implementation per role, with **no** OpenCode adapter, so that there is one obvious place to change model wiring.
5. As a DSF maintainer, I want the LangGraph `StateGraph` annotation per role to be a *pure data shape* (Zod schemas only — no LangGraph imports outside `lib/engine/langgraph/`), so that subgraphs are testable as plain functions.
6. As a DSF maintainer, I want each per-role subgraph to expose the same skeleton (`plan → tool-loop → repair → emit`) with role-specific nodes slotted in, so that adding the next role is a small, mechanical change.
7. As a DSF maintainer, I want three roles (`ci`, `merge`, and any future deterministic helper) to be subgraphs with **no LLM call**, so that the runtime is fast and deterministic on the paths that should be.

### Retries, repair, and resilience

8. As a DSF maintainer, I want bounded repair loops inside each subgraph that retry envelope validation with the `ZodError.issues` carried back into the next tool-loop step, so that a single bad emit no longer requires a human re-dispatch.
9. As a DSF maintainer, I want each subgraph to respect a per-role retry budget (configurable, default 2), so that a stuck Worker surfaces a `human_decision_required` envelope status instead of looping forever.
10. As a DSF maintainer, I want transient-failure retry to mirror the existing pattern (`TIMEOUT`, `RATE_LIMITED`) — exponential backoff, 3 attempts — so that the new runtime inherits the proven behaviour.
11. As a DSF maintainer, I want every subgraph checkpoint to be replayable from any prior step, so that a crashed process can resume from the last good LangGraph state without re-running any LLM call.

### Checkpointing and persistence

12. As a DSF maintainer, I want LangGraph's checkpoint store backed by Sqlite at `<DSF_HOME>/.runs/runs.db`, so that subgraphs resume across process restarts.
13. As a DSF maintainer, I want the audit log (`## Audit`) to remain authoritative for canonical state — LangGraph's checkpoint is for run resumption only, so that state authority stays in the Engine per ADR-0007.
14. As a DSF maintainer, I want every subgraph to rebuild its working state from the latest `## Audit` on resume, so that audit and checkpoint stay consistent.
15. As a DSF maintainer, I want run ids to be deterministic per ticket (e.g. `<feature>-<NN>`), so that the Sqlite file is human-inspectable.

### Tool surface and policy gates

16. As a DSF maintainer, I want every tool the agents see (`read_file`, `search_files`, `apply_patch`, `run_tests`, `run_typecheck`, `inspect_git_diff`, `create_commit`, `list_artifacts`, `read_artifact`, `skill_run`) to be a thin typed wrapper over a `Workspace` / `Repository` / `SkillRegistry` method, so that there is one source of truth for what an agent can do.
17. As a DSF maintainer, I want a `PolicyGate` to wrap every tool, with allowlisted commands, paths, sizes, and durations, so that **no agent path can execute an unrestricted shell**.
18. As a DSF maintainer, I want tool definitions to be wrapped with the Vercel AI SDK `tool()` helper and bound to each subgraph's `ToolLoopAgent`, so that the runtime sees typed Zod input/output and the Engine sees nothing framework-specific.
19. As a DSF maintainer, I want tools to log every call (tool name, inputs SHA, output SHA, duration) into the engine's stdout logger — **not** into `## Audit` — so that `## Audit` stays a pure state-machine record.
20. As a DSF maintainer, I want worktree isolation (git worktree per ticket-run) to live inside the `Workspace` implementation, so that tools can never write outside the worktree without an explicit per-ticket policy override.

### Skills and typed contracts

21. As a DSF maintainer, I want each runtime skill (`skills/<role>/SKILL.md`) to gain a sibling `schemas.ts` (Zod) and `tooling.ts` (which typed tools the role consumes), so that the markdown view stays human-readable while the typed contracts drive the subgraph.
22. As a DSF maintainer, I want `Skill<I,O>` to be a framework-independent interface (input/output Zod schemas + `execute`), so that a skill is a typed contract, not an agent.
23. As a DSF maintainer, I want `skill_run` to be a single typed tool that the `ToolLoopAgent` calls, so that the runtime can compose existing skills without a separate harness per role.

### Human gates and the Engine contract

24. As a DSF maintainer, I want human gates to remain Engine-level via `dsf answer-gate`, so that the Engine owns the audit event, the version-pinned approval (spec/criteria/commit), and the 13-step procedure — re-diffusing gate authority into LangGraph would weaken ADR-0007.
25. As a DSF user, I want subgraphs to surface a `human_decision_required` envelope status (already in `AGENT_RESULT_STATUSES`) when the Worker hits an ambiguity it cannot resolve, so that the existing decision procedure routes the ticket to `awaiting-human-decision` without code changes.
26. As a DSF user, I want `dsf resume <NN>` to keep working — same role resolution via `roleForState(state)`, same refusal codes — so that resuming a ticket after a gate answer is unchanged.

### OpenCode as the human surface

27. As a DSF user, I want OpenCode to remain my CLI/IDE of choice for inspecting and driving the factory — I open a ticket, run `@dsf status`, `@dsf pending`, `@dsf audit <NN>`, or `@dsf answer-gate <NN>` from inside OpenCode — so that my workflow is unchanged.
28. As a DSF maintainer, I want no Engine code path to reference `opencode` after the migration: no provider file, no env injection, no plugin gate, so that the harness does not depend on opencode being installed.
29. As a DSF user, I want `dsf boot-check` to no longer fail if `opencode` is missing on `PATH` (because the workflow runtime doesn't need it), so that the harness boots on a machine that uses OpenCode only as a personal CLI.
30. As a DSF maintainer, I want `.opencode/plugins/dsf-gate.ts` removed from the runtime path (preserved or deleted at the human's option), so that the plugin is no longer load-bearing.

### Distribution and migration

31. As a DSF maintainer, I want the migration to ship as a sequence of vertical-slice tickets under `.scratch/vercel-langgraph/issues/`, with the Engine's external contract unchanged at every step, so that each step is independently reviewable and revertable.
32. As a DSF maintainer, I want the existing `tests/engine/dispatch*.test.ts`, replay harness, and `tests/smoke/full-workflow-smoke.test.ts` to keep asserting the same external behaviour at the CLI seam after the migration — the dispatch tests were migrated to drive the subgraph path (the smoke test remains green unmodified), so that the migration is contract-preserving.
33. As a DSF maintainer, I want `agents/dsf-*.md` to become either (a) thin pointers to the corresponding subgraph or (b) deleted if the human CLI delegates entirely to `dsf`, so that there is one obvious place for role prompts.
34. As a DSF maintainer, I want ADR-0011 to record the migration decision (cross-references ADR-0007, ADR-0008, ADR-0009), so that the rationale survives.
35. As a DSF maintainer, I want `CONTEXT.md` to gain the new terms (`LangGraph Subgraph`, `Vercel AI SDK Agent`, `Policy Gate`, `Coding Agent`, `Workspace`, `Repository`) and retire the opencode-as-runtime framing, so that the glossary tracks the architecture.
36. As a DSF maintainer, I want `docs/spec.md` updated to describe the new dispatch primitive's internal shape (external contract unchanged), so that the source of truth matches the code.

### Testing

37. As a DSF maintainer, I want a good test to verify external behaviour at the CLI seam — never internal implementation — so that tests survive refactors.
38. As a DSF maintainer, I want the replay harness (`tests/engine/replay.test.ts`) extended to drive LangGraph subgraphs end-to-end (drives `dsf dispatch <NN>` and asserts the envelope), so that the migration is contract-verified without an LLM in CI.
39. As a DSF maintainer, I want a new `tests/engine/langgraph/` directory with internal unit tests for the `StateGraph` annotations and repair-loop logic, so that subgraph internals are testable without driving the full CLI.
40. As a DSF maintainer, I want the smoke test (`tests/smoke/full-workflow-smoke.test.ts`) to remain green, proving one ticket `needs-triage → done` through all Workers and both human gates, so that the v0 acceptance criterion still holds.

## Implementation Decisions

1. **Dispatch primitive signature unchanged.** `lib/engine/dispatch.ts:runAgent({ role, prompt, promptArgs, ... }) → Envelope` keeps its current shape. The body builds the right LangGraph subgraph from `roleForState(state)` (reversed: state→role, role→subgraph lookup), invokes it, and returns the typed `Envelope`. The 13-step procedure is still called by the verb handler after `runAgent` returns.

2. **One subgraph per role.** `lib/engine/langgraph/subgraphs/<role>.ts` exports `build<Role>Subgraph()` returning a `StateGraph`. The Engine looks up the right factory via `role → factory` map. Adding a role = adding one file.

3. **Per-role state schema.** Each subgraph declares a `Zod`-backed LangGraph annotation. Fields are role-specific (e.g. triage's `candidateState: TicketState`, implement's `commitSha: Sha | null`). Schemas live alongside the subgraph factory in the same file.

4. **Subgraph skeleton.** Every role's graph has the same skeleton: `plan → toolLoop → repair? → emit`. Three roles are degenerate (no `plan`, no `toolLoop`, no LLM): `ci`, `merge`, and the future `scaffold`. Those subgraphs are pure TS handlers that return a typed envelope.

5. **Tool-loop driver.** The `toolLoop` node wraps a Vercel AI SDK `ToolLoopAgent` (or `generateText` with a manual loop, depending on Vercel AI SDK's recommended pattern at implementation time). The agent binds the tool surface defined in `lib/engine/seams/tools/`.

6. **Tool surface.** Tools: `read_file`, `search_files`, `search_content`, `apply_patch`, `run_tests`, `run_typecheck`, `inspect_git_diff`, `create_commit`, `list_artifacts`, `read_artifact`, `skill_run`. Each is a `{ description, inputSchema (Zod), execute }` triple. The `PolicyGate` wraps every `execute` (allowlisted commands/paths/sizes/durations).

7. **Workspace.** `Workspace` is the typed abstraction over the dispatch's `cwd` + `spawn.run`. Implementations: `LocalWorkspace` (today's behaviour, direct `cwd`), `WorktreeWorkspace` (per-ticket git worktree). The Engine picks the workspace from a per-feature config; default is `LocalWorkspace`.

8. **Repository.** `Repository` owns branches and merges. Today, this logic is scattered; consolidate under `lib/engine/seams/repository.ts`.

9. **Repair loop.** Each subgraph declares a `retryBudget: number` (default 2). On `ZodError` from envelope validation, the `repair` node injects the issues as a user message into the next tool-loop iteration. After `retryBudget` attempts, the subgraph emits `human_decision_required`.

10. **Transient retry.** `TIMEOUT` and `RATE_LIMITED` (matching ADR-0010) retry with exponential backoff (5s → 10s → 20s). The retry happens *inside* the `toolLoop` node, not at the subgraph level.

11. **Checkpointing.** LangGraph `SqliteSaver` at `<DSF_HOME>/.runs/runs.db`. New dep `better-sqlite3`. Thread id: `<feature>-<NN>`. Resumption reads the latest `## Audit` and rebuilds subgraph state.

12. **Concurrency.** Stays serialized per ADR-0003. Sqlite is single-writer for now. Phase 2 may relax this.

13. **OpenCode off the runtime.** `lib/engine/providers/opencode.ts` is **deleted**. `dispatch.ts` no longer reads `OPENCODE_CONFIG_DIR`, `OPENCODE_PERMISSION`, or `OPENCODE_CONFIG_CONTENT`. The harness no longer requires opencode on `PATH` for `dsf boot-check`.

14. **OpenCode as human CLI.** Documentation update only — humans run `opencode` as their IDE/CLI, but they issue `dsf <verb>` commands under the hood. No new code path; no DSF-side adapter required.

15. **Skills as typed contracts.** Each `skills/<role>/SKILL.md` gains a sibling `schemas.ts` and `tooling.ts`. The markdown view stays; the typed contracts are what the subgraph consumes. No SKILL.md is deleted in Phase 1.

16. **Deterministic CI subgraph.** `lib/engine/langgraph/subgraphs/ci.ts` is a 20-line TS handler that runs `lib/ci-runner.ts` and emits a `ci_analysis` envelope via `lib/ci-classification.ts`. No LLM, no `toolLoop`. Removes `agents/dsf-ci.md`'s recipe-prompt oddity.

17. **Deterministic merge subgraph.** `lib/engine/langgraph/subgraphs/merge.ts` runs `git merge`, validates the result, and emits a `merge_analysis` envelope. No LLM.

18. **No second `CodingAgent` adapter.** OpenCode is not a CodingAgent. The only `CodingAgent` impl is `VercelAiSdkCodingAgent` (a thin wrapper around the LangGraph subgraph + Vercel AI SDK call).

19. **Verification.** `verify` is LLM-driven: it reads the implementation commit, runs the acceptance-criteria checklist, and emits `VerifyAnalysis`. The same recipe as today; just runs in a subgraph instead of an opencode subprocess.

20. **Review.** `review` is LLM-driven: emits `ReviewAnalysis` with blocking/non-blocking findings, same envelope shape as today.

21. **Distribution.** Unchanged from ADR-0009. New deps: `ai`, `@ai-sdk/<provider>`, `@langchain/langgraph`, `better-sqlite3`. Bundle shape gains `lib/engine/langgraph/` and `lib/engine/seams/`.

22. **Test seam.** One: the `dsf` CLI as a black-box subprocess. Internal unit tests in `tests/engine/langgraph/` are allowed for fast iteration but are not canonical.

23. **ADRs.**
    - `docs/adr/0011-vercel-langgraph-dispatch.md` (proposed). Records the migration decision, supersedes nothing (additive to ADR-0007, ADR-0008, ADR-0009).
    - ADR-0009's "single-install harness" framing is updated to reflect that the Harness no longer ships a worker runtime — only the Engine + LangGraph subgraphs + plain TS services.

24. **Glossary churn.** `CONTEXT.md` gains entries for `LangGraph Subgraph`, `Vercel AI SDK Agent`, `Policy Gate`, `Coding Agent`, `Workspace`, `Repository`, and retires the opencode-as-runtime framing under `Provider`.

## Testing Decisions

A good test verifies external behaviour at the CLI seam — never internal implementation. A test that asserts on a private function's output, mocks `engine/dispatch.ts` from inside a verb test, or peeks into LangGraph internals is a smell; rewrite it as a CLI invocation.

**Acceptance tests (canonical):**

| Module tested | Driver |
|---|---|
| `engine/verbs/status.ts`, `pending.ts`, `tickets.ts`, `ticket.ts`, `audit.ts` | existing `tests/engine/verbs/*` — unchanged |
| `engine/verbs/dispatch.ts` (full subgraph path) | `tests/engine/replay.test.ts` — replay driver emits canned envelopes; test invokes `dsf dispatch <NN>` and asserts the resulting `Status:` + `## Audit` |
| `engine/verbs/answer-gate.ts`, `resume.ts`, `intake.ts` | existing — unchanged |
| Full smoke (`needs-triage → done`) | `tests/smoke/full-workflow-smoke.test.ts` — unchanged |
| New: deterministic `ci` subgraph | `tests/engine/langgraph/ci.test.ts` — drives the subgraph directly, asserts `ci_analysis` envelope |
| New: deterministic `merge` subgraph | `tests/engine/langgraph/merge.test.ts` — drives the subgraph directly, asserts `merge_analysis` envelope |
| New: repair loop | `tests/engine/langgraph/repair.test.ts` — feeds a subgraph a malformed envelope and asserts the retry path emits a corrected envelope within the budget |

**Internal unit tests (allowed, not canonical):**

| Module | Test file |
|---|---|
| `engine/langgraph/subgraphs/<role>.ts` | `tests/engine/langgraph/<role>.test.ts` — direct subgraph invocation, mock tool surface |
| `engine/seams/workspace.ts`, `repository.ts`, `policy-gate.ts` | `tests/engine/seams/` |
| `engine/seams/tools/<tool>.ts` | `tests/engine/seams/tools/` — one file per tool, exercises the Zod schema and the policy gate |

**Prior art:**

- `tests/engine/replay.test.ts` — replay driver pattern is reused for the new dispatch.
- `tests/engine/dispatch.test.ts` — proves the dispatch contract end-to-end; the migration must keep this green.
- `tests/smoke/full-workflow-smoke.test.ts` — the v0 acceptance criterion; preserved verbatim.
- `tests/orchestrator-decide.test.ts` — validates the 13-step procedure against canned envelopes; reused post-migration.

## Out of Scope

- **PostgreSQL** persistence (Sqlite-only, per the brief).
- **Temporal** or external job queues (in-process + Sqlite only).
- **Next.js, NestJS, Mastra** (per the brief).
- **Per-provider model selection** beyond what `@ai-sdk/<provider>` ships today.
- **Container / microVM isolation** (Phase 2). Today's `LocalWorkspace` is enough.
- **External CI integration** (Phase 2 — `lib/ci-runner.ts` stays the inline recipe).
- **Live, single-graph workflow per ticket** from intake → done with `interrupt()` for gates (Phase 2). Gates stay Engine-level in Phase 1.
- **Per-Sub-agent worktrees** — *implemented, not out of scope*: ticket 12
  ships the typed `WorktreeWorkspace` (spec ID7 / US20) at
  `<DSF_HOME>/.worktrees/<feature>/<NN>/`, selected via `dsf.config.json`
  `workspace.kind`. The earlier "Phase-2 follow-on" framing is superseded by
  the implementation ticket.
- **MCP / external tool servers** beyond the typed tool surface.
- **Streaming UX** for long-running subgraphs (the audit log + `dsf audit` is the human-visible surface).

## Further Notes

- **Migration is many tickets, one PR per phase.** Each step in the 9-phase migration below is a separate ticket under `.scratch/vercel-langgraph/issues/`. The Engine's external contract does not change at any step.

  1. **Define interfaces.** Add `lib/engine/seams/{skill,coding-agent,workspace,repository,artifact-store,policy-gate}.ts`. Pure types + Zod. Existing concrete implementations stay; seams are introduced *behind* them.
  2. **Wrap existing surfaces.** Replace `lib/engine/providers/opencode.ts` with `LocalWorkspace` and `WorktreeWorkspace`. No behaviour change for callers. OpenCode is no longer a workflow backend.
  3. **Convert skill prompts to typed contracts.** Each runtime skill (`skills/<role>/SKILL.md`) gets a sibling `schemas.ts` (Zod) and `tooling.ts` (which typed tools it consumes). Markdown stays as the human-readable view.
  4. **Replace direct model calls with Vercel AI SDK.** Add `ai`, `@ai-sdk/<provider>`, `@langchain/langgraph`, `better-sqlite3`. Build `lib/ai/provider.ts` exposing a configured model. Smoke-test `generateObject` against a stub role.
  5. **Build the planner as a LangGraph node.** Standalone subgraph that does `plan → emitDispatchPlan`, used to exercise the runtime in isolation.
  6. **Move one worker into a LangGraph subgraph.** Start with `triage` (smallest, no human gate). `dispatch.runAgent({role:'triage'})` returns the same envelope, now via `StateGraph`. Existing replay tests must pass unmodified.
  7. **Add test/repair and review loops per subgraph.** Bounded retry on envelope-validation failures with feedback from `ZodError.issues`. Migrate `refine` → `implement` (native Vercel AI SDK agent) → `review` → `verify` → `merge`, one ticket per role. A parallel chain migrates `ci` to a deterministic subgraph with no LLM call.
  8. **Add checkpointing, persistence, isolation, policy gates.** Wire LangGraph `SqliteSaver` to `<DSF_HOME>/.runs/runs.db`. Add per-tool policy gate (allowlisted commands, paths, sizes, durations) inside the tool wrappers.
  9. **Retire OpenCode from the runtime.** Delete the opencode provider's workflow path. `agents/dsf-*.md` files become thin pointers to the corresponding subgraph. ADR-0011, `CONTEXT.md`, `docs/spec.md` updated.

- **Backward compatibility.** The Engine's external contract is preserved. Existing tests pass unmodified. Upstream projects on the prior Harness layout do not need to migrate (ADR-0009's distribution model still holds; only the runtime carrier changes).

- **Naming.** `VercelAiSdkCodingAgent` is the carrier name; `LangGraph Subgraph` is the role-shape name; `Workspace` and `Repository` are the typed IO abstractions. The `dsf` binary stays `dsf`. The skill names (`triage`, `refine`, `implement`, `ci`, `review`, `verify`, `merge`) are unchanged.

- **Open question for implementation:** should subgraphs stream partial envelopes to the audit log as they run (for live progress), or only emit on completion? Recommend: no streaming; subgraphs emit exactly one envelope on completion (or zero on a permanent failure). Live progress stays in the engine's stdout logger. Audit log stays a state-machine record, per ADR-Q19.

- **Open question for implementation:** how is the `model` chosen per subgraph (today, the model is opencode-managed)? Recommend: a per-role config in `dsf.config.json` (e.g. `{ "triage": "anthropic/claude-sonnet-4-5", "implement": "anthropic/claude-sonnet-4-5" }`); absent the config, a single default from `DSF_MODEL`. This stays out of the runtime contract — internal config only.
