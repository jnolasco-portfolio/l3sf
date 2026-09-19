Status: ready-for-agent

# TypeScript workflow engine; OpenCode as CLI worker

## Problem Statement

DSF today drives tickets through its canonical state machine via the **opencode Orchestrator** (`agents/dsf-orchestrator.md`) — a 25 KB opencode primary agent prompt whose body contains the boot procedure, intake pipeline, 30-transition routing, the 13-step decision procedure, the audit schema, the CI recipe, and the per-state Sub-agent dispatch instructions. Every state transition, every gate check, every audit append, and every Sub-agent invocation lives inside one LLM prompt that re-reads itself on every turn. Sub-agents are opencode `mode: subagent` entries invoked via opencode's subagent mechanism; their output arrives as prose plus a structured `agent_result` envelope that the Orchestrator validates by reading it back out of opencode's response.

Three concrete pains fall out of this:

1. **State authority is diffused.** The Orchestrator is an LLM process; TypeScript (`lib/orchestrator-decide.ts`, `lib/state-machine.ts`, `lib/audit-log.ts`, `lib/ticket-file.ts`) is a library of pure helpers called from the prompt. Every transition requires the LLM to faithfully execute a 13-step checklist, and there is no software-level guarantee that the canonical state and the audit log stay consistent under failure.
2. **The audit log is a side effect of an LLM turn.** `## Audit` is appended only if the Orchestrator's prompt-following succeeds. A crashed session, a malformed `agent_result`, or a Sub-agent disagreement leaves the state machine in whatever the last successful audit described, with no recovery path other than "re-prompt and hope."
3. **Per-role tool allowlists and prompt content are tangled.** Each Sub-agent's prompt is a markdown file with its own frontmatter (temperature, tools, description); the Orchestrator's prompt contains the dispatch instructions and per-role tool rules. Adding a second agent backend (codex, claude-code) requires editing the Orchestrator prompt because the Sub-agent invocation goes through opencode's subagent mechanism, not a pluggable CLI seam.

The user wants an inversion: **TypeScript owns the state machine**; **OpenCode is a CLI worker** invoked per Sub-agent task.

## Solution

A TypeScript workflow engine — a CLI `dsf <verb> [args]` — that owns the canonical ticket state, the audit log, the per-ticket `flock`, the 13-step decision procedure, and the dispatch lifecycle. OpenCode is invoked per Sub-agent task via `opencode run --agent dsf-<role> "..."` and treated as an opaque LLM worker: TS sees only the exit code and the `<agent_result>{...}</agent_result>` envelope the agent emits on stdout. The orchestration prompt retires; the Sub-agent files become **worker prompts** addressed by `--agent`. The 13-step procedure becomes a pure function called from inside verb handlers.

The architecture is layered with strictly downward dependencies:

1. **CLI** — `bin/dsf.ts` and `lib/engine/router.ts`. Parses args, routes to verbs.
2. **Verb** — `lib/engine/verbs/<name>.ts`. Workflow logic; composes engine + state-machine primitives.
3. **Engine** — `lib/engine/dispatch.ts`, `spawn.ts`, `envelope.ts`, `providers/`. Subprocess lifecycle, envelope parsing, validation. Provider-agnostic.
4. **State-machine** — existing `lib/state-machine.ts`, `audit-log.ts`, `ticket-file.ts`, `orchestrator-decide.ts`, `orchestrator-intake.ts`. Pure functions and atomic IO; unchanged in shape.

The single seam is the `dsf` CLI: every acceptance test invokes `dsf <verb> [args]` in a subprocess and asserts on stdout/stderr/exit-code plus the resulting ticket file state.

This supersedes ADR-0002 ("Orchestrator as opencode primary agent"). New ADRs `0007` (this engine) and `0008` (the dispatch envelope contract) record the decision.

## User Stories

### Boot surface and ergonomics

1. As a DSF user, I want to invoke DSF from my terminal with `dsf <verb> [args]`, so that I can drive the workflow without opening a separate TUI.
2. As a DSF user, I want each workflow operation to be a verb subcommand (`status`, `pending`, `dispatch`, `answer-gate`, etc.), so that the surface is scriptable and discoverable.
3. As a DSF user, I want `dsf --help` to list every verb with one-line descriptions, so that I can learn the CLI without reading the source.
4. As a DSF user, I want read-only verbs (`status`, `pending`, `tickets`, `ticket`, `audit`) to be safe to run at any time without mutating state, so that I can inspect before acting.
5. As a DSF user, I want the `dsf` CLI to exit non-zero with a structured refusal code on failure, so that shell pipelines and CI detect errors.
6. As a DSF user, I want the `dsf` CLI to run via `tsx` with no build step, so that editing a `.ts` file in `lib/` is immediately reflected on the next invocation.

### State authority

7. As a DSF maintainer, I want TypeScript to be the sole writer of `Status:` and `## Audit`, so that the canonical state and the audit log are always consistent under failure.
8. As a DSF maintainer, I want the 13-step decision procedure to be a pure function call inside verb handlers — not an LLM-in-the-loop checklist — so that it executes deterministically.
9. As a DSF maintainer, I want every state transition to append an audit event under the existing per-ticket `flock` with atomic `mv`, so that concurrent dispatches cannot corrupt tickets (carried over from ADR-0003).
10. As a DSF maintainer, I want a Sub-agent dispatch failure (timeout, validation failure, malformed envelope) to be recorded as a `rejection` audit event without crashing the engine, so that the workflow can be inspected and re-driven.

### Dispatch

11. As a developer, I want each `dsf dispatch <NN>` to spawn exactly one `opencode run --agent dsf-<role> "..."` invocation, so that the LLM call is observable and bounded.
12. As a developer, I want the dispatch primitive to extract the agent's final result from a `<agent_result>{...}</agent_result>` XML tag in stdout, so that the wire format is independent of opencode's internal event stream.
13. As a developer, I want the extracted envelope to be validated against a Zod discriminated union keyed by `kind`, so that the role-specific analysis block is type-checked at the parse boundary.
14. As a developer, I want each Sub-agent's prompt to be auto-appended with a one-line envelope instruction at dispatch time, so that the worker prompts themselves stay focused on role-specific procedure.
15. As a developer, I want the dispatch primitive to enforce idle and completion timeouts (matching sandcastle's pattern), so that a hanging opencode invocation cannot stall the workflow indefinitely.
16. As a developer, I want the `OPENCODE_BIN` env var to override the opencode binary path, so that tests can substitute a mock binary without editing config.
17. As a developer, I want opencode binary resolution to fall back to `package.json` `dsf.opencodeBin`, then `which opencode`, then a clear `OPENCODE_BIN_NOT_FOUND` refusal, so that misconfigurations are diagnosable.

### Provider abstraction

18. As a DSF maintainer, I want a `lib/engine/providers/` directory with a typed `AgentProvider` interface, so that adding a second backend (codex, claude-code) is a single file plus a one-line dispatch lookup.
19. As a DSF maintainer, I want `lib/engine/providers/opencode.ts` to be the only opencode-specific code, so that other layers are unaware of CLI flags and stdout shapes.
20. As a DSF maintainer, I want the dispatch primitive to be provider-agnostic — its signature is `runAgent({ role, prompt, promptArgs }) → Envelope` — so that verb handlers do not change when providers are added or swapped.

### Human gates and intake

21. As a developer, I want `dsf answer-gate <NN> --decision=<decision>` to record a human decision and resume the workflow, so that the four human gates (refine approval, scope-change decision, ship approval, env-blocked ask) are scriptable from the CLI.
22. As a developer, I want `dsf intake --feature=<slug> --identity=<id>` to perform the existing intake pipeline (ADR-0006) and dispatch the Triage worker, so that the canonical DSF shape is preserved across the inversion.
23. As a developer, I want `dsf resume <NN>` to inspect the ticket's current state, determine which Sub-agent (or human-gate answer) is pending, and dispatch accordingly, so that I do not have to remember which verb applies.

### Observability

24. As a DSF maintainer, I want read-only verbs (`status`, `pending`, `tickets`, `ticket`, `audit`) to produce structured output suitable for shell pipelines, so that downstream tooling (CI, dashboards) can consume them.
25. As a developer, I want `dsf audit <NN>` to print the full `## Audit` history as line-delimited JSON, so that I can grep and filter without parsing markdown.
26. As a DSF maintainer, I want dispatch lifecycle telemetry (exit code, duration, envelope SHA) to flow through the engine's logger rather than the audit log, so that `## Audit` stays a pure state-machine record (carried over from ADR-Q19).

### Testing

27. As a DSF maintainer, I want a replay harness (`tests/engine/replay.test.ts`) that drives `dsf dispatch <NN>` against a mock opencode binary emitting canned `<agent_result>` envelopes, so that the full dispatch + 13-step + audit path is tested without an LLM in CI.
28. As a DSF maintainer, I want a spawn-lifecycle test (`tests/engine/spawn.test.ts`) that exercises timeout, exit-code, and signal handling against a tiny node script, so that subprocess edge cases are covered.
29. As a DSF maintainer, I want the existing `tests/smoke/full-workflow-smoke.test.ts` replaced by a replay-driven script that drives one ticket from `needs-triage` to `done` through all six Sub-agents and all human gates, so that the v0 acceptance criterion still proves end-to-end correctness (carried over from CONTEXT.md "v0 acceptance criterion").
30. As a DSF maintainer, I want every acceptance test to invoke `dsf <verb>` as a black-box subprocess, so that the tests verify the contract from outside and survive internal refactors.

### Distribution and migration

31. As a DSF maintainer, I want the new engine to ship as part of the existing copy-paste bundle (ADR-0001), so that upstream projects adopt it without new dependencies.
32. As a DSF maintainer, I want the `agents/dsf-orchestrator.md` file retired (moved to `agents/.retired/` for the audit trail) once the engine is greenfield-green, so that the opencode primary-agent concept is gone.
33. As a DSF maintainer, I want `opencode.json` to no longer reference a `default_agent`, so that the opencode TUI does not boot DSF by accident.
34. As a DSF maintainer, I want `CONTEXT.md` to gain the six new terms (`DSF Engine`, `Dispatch Envelope`, `Dispatch Primitive`, `Verb`, `Worker`, `Provider`) and retire `Orchestrator-as-primary-agent`, so that the glossary tracks the architecture.
35. As a DSF maintainer, I want `zod` added to `package.json` as the single new runtime dep, so that the envelope schema is declaratively validated.

### Documentation

36. As a DSF maintainer, I want ADR-0007 to record the inversion decision (architecture, layers, supersession of ADR-0002), so that the rationale survives.
37. As a DSF maintainer, I want ADR-0008 to record the dispatch envelope contract (wire format, Zod schema, last-block-wins extraction), so that the carrier is documented alongside the engine.
38. As a DSF maintainer, I want `docs/spec.md` updated to describe the inverted architecture, so that the source of truth matches the code.

## Implementation Decisions

1. **CLI entry point** — `bin/dsf.ts` is the single npm bin target. It receives args, calls `engine/router.ts:route(verb, args)`, exits with the verb's exit code. Runs via `tsx`; no build step.

2. **Router** — `lib/engine/router.ts` is a one-function registry. `route(verb, args)` looks up the verb in a `Map<string, VerbHandler>` and calls `handle(args) → Promise<exitCode>`. Unknown verbs exit with a `VERB_NOT_FOUND` refusal.

3. **Verb layer** — `lib/engine/verbs/<name>.ts` exports `handle(args) → Promise<exitCode>`. Each verb is a thin orchestration script that reads from `lib/engine/dispatch.ts`, `lib/orchestrator-decide.ts`, `lib/audit-log.ts`, and `lib/ticket-file.ts` to advance one workflow step or answer one query.

4. **Dispatch primitive** — `lib/engine/dispatch.ts` exports `runAgent({ role, prompt, promptArgs }) → Envelope` (or throws `DispatchError`). It:
   - resolves the provider via `providers/types.ts:resolveProvider(role)`
   - renders the prompt by concatenating `agents/dsf-<role>.md` + a one-line envelope instruction + the rendered context block
   - calls `providers/<name>.ts:spawn({ prompt })` (which uses `spawn.ts` for subprocess lifecycle)
   - extracts the last `<agent_result>...</agent_result>` block from captured stdout
   - validates against `envelope.ts:DispatchEnvelopeSchema` (Zod discriminated union)
   - returns the typed envelope

5. **Subprocess helper** — `lib/engine/spawn.ts` exports `run({ command, args, env, idleTimeoutMs, completionTimeoutMs }) → { stdout, stderr, exitCode, durationMs }`. Uses Node's `child_process.spawn` directly. Idle timeout kills the process if no stdout output for `idleTimeoutMs`. Completion timeout is reserved for future use (sandcastle's pattern for hanging processes after a completion signal); v1 uses idle timeout only.

6. **Provider interface** — `lib/engine/providers/types.ts` defines `AgentProvider` with `name`, `spawn({ prompt }) → { command, args }`. Each provider file exports a `register()` that the dispatch primitive looks up.

7. **Provider: opencode** — `lib/engine/providers/opencode.ts` resolves `opencode` binary via `OPENCODE_BIN` env var → `package.json` `dsf.opencodeBin` config → `which opencode` → throws `OPENCODE_BIN_NOT_FOUND` with the boot-check refusal code. Returns `{ command: <opencode>, args: ["run", "--agent", `dsf-${role}`, "--prompt", <expanded>] }`.

8. **Envelope carrier** — Agents emit their final `agent_result` inside `<agent_result>...</agent_result>` tags on stdout, then exit. The dispatch primitive locates the LAST `<agent_result>` block (handles retries emitting multiple), extracts the JSON, validates, and discards everything else. The auto-injected envelope instruction is one line: *"When done, emit your final `agent_result` envelope as JSON inside `<agent_result>...</agent_result>` tags and exit."*

9. **Envelope schema** — `lib/engine/envelope.ts` exports `DispatchEnvelopeSchema = z.discriminatedUnion('kind', [...])` with seven variants: `triage`, `refine`, `implement`, `review`, `verify`, `merge`, and `human_gate`. Each variant mirrors the analysis block currently in `lib/agent-result.ts` (`triage_analysis`, `refine_analysis`, `implement_analysis`, `review_analysis`, `verification_analysis`, `merge_analysis`, plus a `human_gate` variant for `dsf answer-gate`). The discriminator is `kind`.

10. **13-step procedure** — `lib/orchestrator-decide.ts` becomes a pure function `decide(envelope, ticket) → { transitionId, fromState, toState, reason, ... }`. No LLM involvement. The orchestrator-intake.ts module is similarly a pure function called from the `intake` verb handler.

11. **Read-only verbs** — `status`, `pending`, `tickets`, `ticket`, `audit`. Each is a thin wrapper that reads the audit log + ticket files and prints structured output (JSON or human-readable depending on a `--format` flag).

12. **Write verbs** — `dispatch`, `answer-gate`, `resume`, `intake`, `boot-check`. Each calls `dispatch.ts:runAgent` (or `decide.ts:decide` for human-gate answers) and writes the resulting transition to `## Audit`.

13. **Audit schema** — Unchanged. Existing event types (`transition`, `rejection`, `note`) are sufficient. Dispatch lifecycle telemetry (exit code, duration, envelope SHA) goes to the engine's stdout logger, NOT to `## Audit`. Rationale: the audit log's purpose is state-machine traceability, not operational telemetry.

14. **Retry policy** — None in v1. Every failure (validation, timeout, malformed envelope) records a `rejection` audit event and returns exit 1. The audit event's reason carries the validation error verbatim. The human re-runs `dsf dispatch <NN>`. Future ADR-0009 may add a single retry on validation failure.

15. **Worktrees** — None in v1. The dispatch primitive operates on the working tree directly. Future `lib/engine/workspace.ts` will own the worktree lifecycle if/when parallelism or per-Sub-agent isolation is needed.

16. **Concurrency model** — Fresh `opencode run` subprocess per dispatch. No long-lived `opencode serve`. Pays MCP/plugin cold-start per dispatch (~5–15s); the simplest correct implementation.

17. **Opencode binary resolution** — `OPENCODE_BIN` env var → `package.json` `dsf.opencodeBin` config field → `which opencode` → clear `OPENCODE_BIN_NOT_FOUND` refusal referencing the boot-check pattern. Configurable only via env var or package.json; no CLI flag (boot-time config, not invocation-time config).

18. **Worker prompt auto-injection** — The dispatch primitive appends the envelope instruction to the rendered prompt at dispatch time. The six `agents/dsf-*.md` files themselves do not change. This keeps role-specific procedures in the worker prompt and the envelope contract in the engine.

19. **Distribution** — Unchanged from ADR-0001. The bundle adds `bin/`, `lib/engine/`, and one new dep (`zod`). Upstream projects copy-paste the same way; the `bin/dsf.ts` becomes part of the copied bundle.

20. **Test seam** — One: the `dsf` CLI as a black-box subprocess. All acceptance tests run via `tsx bin/dsf.ts <verb> ...`. Internal unit tests for `engine/dispatch.ts`, `engine/spawn.ts`, and `engine/envelope.ts` are allowed for fast iteration but are not the canonical test surface.

21. **Replay harness** — `tests/engine/replay.test.ts` sets `OPENCODE_BIN` to a node script (`tests/engine/replay-driver.mjs`) that reads a JSON script of canned `<agent_result>` envelopes (one per dispatch) and emits each in turn. The test invokes `dsf dispatch <NN>` repeatedly and asserts the resulting `Status:` line + `## Audit` history matches expected.

22. **Spawn lifecycle test** — `tests/engine/spawn.test.ts` invokes `dsf dispatch <NN>` with `OPENCODE_BIN` set to various small node scripts (exit 0, exit 1, hang, emit non-UTF-8, emit empty stdout) and asserts the dispatch primitive's behavior.

23. **Smoke test rewrite** — `tests/smoke/full-workflow-smoke.test.ts` becomes a driver of canned envelopes from `tests/smoke/canned-envelopes/<ticket>.json`, invoking `dsf` verbs end-to-end. The acceptance criterion (one ticket from `needs-triage` to `done` through all six Sub-agents and both human gates with a complete valid `## Audit`) is preserved.

24. **ADRs** —
    - `docs/adr/0007-typescript-workflow-engine.md` (proposed). Supersedes ADR-0002. Documents the layered architecture, the provider abstraction, the migration cut-over.
    - `docs/adr/0008-dispatch-envelope.md` (proposed). Documents the envelope schema, the wire format, the per-role variants, the last-block-wins extraction rule.
    - `docs/adr/0002-orchestrator-as-primary-agent.md` updated to `superseded by ADR-0007`.

25. **Glossary churn** — `CONTEXT.md` gains six entries (`DSF Engine`, `Dispatch Envelope`, `Dispatch Primitive`, `Verb`, `Worker`, `Provider`) and the existing `Orchestrator` entry is reframed to mean "the TS engine" rather than "the opencode primary agent."

## Testing Decisions

A good test verifies external behavior at the CLI seam — never internal implementation. A test that asserts on a private function's output, mocks `engine/dispatch.ts` from inside a verb test, or peeks into `engine/` internals is a smell; rewrite it as a CLI invocation.

**Acceptance tests (canonical):**

| Module tested | Driver |
|---|---|
| `engine/verbs/status.ts` | `tests/engine/verbs/status.test.ts` — invokes `dsf status` against a fixture tree; asserts exit code and stdout shape |
| `engine/verbs/pending.ts` | `tests/engine/verbs/pending.test.ts` — same shape |
| `engine/verbs/dispatch.ts` | `tests/engine/replay.test.ts` — replay driver emits canned envelopes; test invokes `dsf dispatch <NN>` |
| `engine/verbs/answer-gate.ts` | `tests/engine/verbs/answer-gate.test.ts` — invokes `dsf answer-gate <NN> --decision=approve_refinement` against a ticket at `spec-awaiting-human`; asserts transition |
| Full smoke (needs-triage → done) | `tests/smoke/full-workflow-smoke.test.ts` (rewritten) — replay driver + CLI invocation |

**Internal unit tests (allowed, not canonical):**

| Module | Test file |
|---|---|
| `engine/spawn.ts` | `tests/engine/spawn.test.ts` — node-script mocks for exit codes, hangs, malformed stdout |
| `engine/envelope.ts` | `tests/engine/envelope.test.ts` — Zod schema validation per variant |
| `engine/dispatch.ts` | `tests/engine/dispatch.test.ts` — provider abstraction, prompt rendering, error paths |

**Prior art:**

- `tests/smoke/full-workflow-smoke.test.ts` (existing) — the canonical end-to-end test; preserved in spirit, rewritten as a replay-driven CLI invocation.
- `tests/orchestrator-decide.test.ts` (existing) — validates the 13-step procedure against canned envelopes. Same shape applies post-inversion; the test file becomes the canonical test for `lib/orchestrator-decide.ts:decide`.
- `tests/intake-runtime.test.ts` (existing) — validates intake normalization. Re-run unchanged after the inversion; `intake` verb wraps the same runtime.

## Out of Scope

- **Worktrees.** Per-ticket git worktree isolation is deferred. Future `lib/engine/workspace.ts` will own the lifecycle if parallelism is wanted.
- **Retry policy.** No retries on validation failure or timeout. ADR-0009 stub deferred.
- **Parallel dispatch.** No `Promise.all` over multiple tickets. ADR-0003 (per-ticket serialization) is unchanged.
- **Second agent provider.** `lib/engine/providers/opencode.ts` only. The interface is defined; future providers land as separate files.
- **`opencode serve` / `--attach` long-lived mode.** Fresh subprocess per dispatch.
- **Web UI / TUI for `dsf`.** CLI only in v1.
- **Audit-schema extensions.** Dispatch lifecycle stays out of `## Audit`; goes to stdout logger.
- **Sandboxing.** DSF runs on the local filesystem; no Docker/Podman/Vercel abstraction (sandcastle's `SandboxProvider` is not adopted; the dispatch primitive runs on the host).
- **`tsup` build for `bin/dsf`.** `tsx` direct execution in v1.
- **`blocked` state and Phase 2 transitions** (ADR-0005). Unchanged.
- **Remote tracker kinds beyond `Local Markdown`.** The intake pipeline already supports them via `lib/intake-fetch.ts`; the inversion does not touch this.

## Further Notes

- **Migration is one PR.** The greenfield engine is built behind `tests/engine/replay.test.ts` first; once greenfield is green against canned envelopes, the opencode Orchestrator prompt retires in the same PR (moved to `agents/.retired/dsf-orchestrator.md`). `opencode.json` drops `default_agent`. The smoke test rewrites from opencode-spawning to replay-driving.
- **Backward compatibility for upstream projects.** None. ADR-0002 is superseded; upstream projects adopting DSF v0 must migrate. The migration is mechanical: drop the opencode Orchestrator primary agent; use `dsf` CLI instead.
- **Naming.** `Engine` is used in the spec and ADRs; `workflow engine` in the user-facing docs. The `dsf` binary is invoked as `dsf`, not `dsf-engine`.
- **Bundle shape.** The bundle gains `bin/dsf.ts` and `lib/engine/`. The six `agents/dsf-*.md` files stay; the `agents/dsf-orchestrator.md` file retires. The `skills/` directory is unchanged (DSF-runtime skills continue to ship; the dispatch primitive does not load them — only the worker prompts do, on demand inside each `opencode run`).
- **Open question for implementation:** should `dsf dispatch <NN>` accept a `--role` override (for testing or for manual re-dispatch of a specific Sub-agent), or should role selection be strictly derived from the ticket's current state? Recommend: no override in v1; role selection is deterministic from state. If a manual override is needed, `dsf ticket <NN>` already exposes the current state and the next expected role.
