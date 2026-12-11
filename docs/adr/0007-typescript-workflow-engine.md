---
status: accepted
---

# TypeScript workflow engine; opencode as CLI worker

L3SF runs its workflow as a TypeScript engine — a `l3sf <verb> [args]` CLI that owns the canonical ticket state, the audit log, the per-ticket `flock`, the 13-step decision procedure, and the dispatch lifecycle. Opencode is invoked per Sub-agent task as a worker via `opencode run --agent l3sf-<role> --prompt <rendered>` and treated as an opaque LLM subprocess: the engine sees only the exit code, the captured stdout, and the `<agent_result>{...}</agent_result>` envelope the worker emits. The opencode primary-agent Orchestrator that previously drove the workflow is retired.

This supersedes ADR-0002 ("Orchestrator as opencode primary agent").

## Context

Under ADR-0002, `agents/l3sf-orchestrator.md` — a large opencode primary agent prompt — was the workflow's controller: boot procedure, intake pipeline, state-machine routing, the 13-step decision procedure, the audit schema, the CI recipe, and per-state Sub-agent dispatch instructions all lived inside one LLM prompt that re-read itself on every turn, with TypeScript (`lib/orchestrator-decide.ts`, `lib/state-machine.ts`, `lib/audit-log.ts`, `lib/ticket-file.ts`) as a library of pure helpers called from the prompt. Sub-agents were opencode subagents whose structured `agent_result` envelope the Orchestrator validated by reading it back out of opencode's response.

Three concrete pains:

1. **State authority is diffused.** Every transition required the LLM to faithfully execute a 13-step checklist; there was no software-level guarantee that the canonical state and the audit log stay consistent under failure.
2. **The audit log is a side effect of an LLM turn.** `## Audit` was appended only if prompt-following succeeded; a crashed session, a malformed `agent_result`, or a Sub-agent disagreement left the state machine wherever the last successful audit described, with no recovery path.
3. **Per-role tool allowlists and prompt content were tangled, and the seam was opencode-specific.** Adding a second backend (codex, claude-code) meant editing the Orchestrator prompt, because Sub-agent invocation went through opencode's subagent mechanism rather than a pluggable CLI seam.

## Decision

Invert the control flow: **TypeScript owns the state machine; opencode is a CLI worker invoked per Sub-agent task.** The engine is layered with strictly downward dependencies:

1. **CLI** — `bin/l3sf.ts` and `lib/engine/router.ts`. Parses argv, routes to verbs, exits with the verb's exit code. Runs via `tsx`; no build step.
2. **Verb** — `lib/engine/verbs/<name>.ts`. Workflow logic; composes the engine and state-machine primitives. v1 ships twelve verbs: `status`, `pending`, `tickets`, `ticket`, `audit`, `dispatch`, `answer-gate`, `resume`, `intake`, `boot-check`, `tick`, `drive`. Read-only verbs never mutate state; write verbs validate before transitioning.
3. **Engine** — `lib/engine/dispatch.ts` (the dispatch primitive), `spawn.ts` (subprocess lifecycle with an idle-timeout watchdog), `envelope.ts` (the wire format; see ADR-0008), and `providers/` (the typed `AgentProvider` abstraction). The dispatch primitive is provider-agnostic: `runAgent({ role, prompt, promptArgs }) → Envelope`, resolving the provider from a role→provider registry. `opencode` is the only provider in v1; a second backend is one provider file plus a one-line registry lookup.
4. **State-machine** — the existing pure-function surface: `lib/state-machine.ts`, `audit-log.ts`, `ticket-file.ts`, `orchestrator-decide.ts`, `orchestrator-intake.ts`. Unchanged in shape; the 13-step decision procedure is a pure function (`decide(...)`) called from inside write-verb handlers. No LLM in the decision loop.

OpenCode resolves its binary via `OPENCODE_BIN` env var → `package.json` `l3sf.opencodeBin` → `which opencode` → a clear `OPENCODE_BIN_NOT_FOUND` refusal.

**Migration cut-over.** Once the engine was green against the replay harness, the opencode Orchestrator primary agent retired: `agents/l3sf-orchestrator.md` moved to `agents/.retired/l3sf-orchestrator.md` for the audit trail; `opencode.json` no longer references a `default_agent`; the hand-written `lib/agent-result.ts` validator (and its `AgentResult` shape) was deleted and every reference now routes through `lib/engine/envelope.ts` (`Envelope`, `FlattenedEnvelope`, `flattenEnvelope`). The `l3sf-orchestrator` actor identity lives on as the engine's identity for audit events, and is the audit actor for the inline-CI `ci` role (ADR-0008). The seven Sub-agent prompt files (`agents/l3sf-<role>.md`, including the inline-CI `agents/l3sf-ci.md`) stay and become worker prompts addressed by `--agent`; the dispatch instructions that used to live in the Orchestrator prompt now live in the dispatch primitive and the Dispatch Envelope (ADR-0008).

## Considered options

- *Keep the Orchestrator primary agent; harden the prompt* — rejected: state authority stays diffused in an LLM process, the audit log stays a side effect of an LLM turn, and adding a second backend still requires editing the prompt (the original shape of ADR-0002).
- *TypeScript as a richer library, still driven by the prompt* — rejected: the prompt remains the entry point and the invariant-checker, so the state/audit consistency guarantee is still not software-level.
- *Adopt an external orchestration framework or workflow runner* — rejected: overkill for a copy-paste local-LLM bundle (ADR-0001); the workflow is small and the seam is trivial (one subprocess + a validated stdout envelope).
- *TypeScript workflow engine; opencode as CLI worker* — chosen: the state machine, audit log, and decision procedure are ordinary TS code executed deterministically; every acceptance test drives the `l3sf` CLI as a black-box subprocess.

## Consequences

- `zod` is the single new dependency, added to `package.json` (`zod` in devDependencies; no other new deps). The envelope schema is declaratively validated at the parse boundary.
- `bin/l3sf.ts` runs via `tsx` (`npm run l3sf`), so editing a `.ts` file is immediately reflected on the next invocation; no build step (spec ID #6).
- The 13-step decision procedure is a pure function inside write-verb handlers; transition application appends the audit event under the per-ticket `flock` with atomic `.tmp` + `mv` write, and a dispatch failure records a `rejection` audit event without crashing the engine. ADR-0003 (per-ticket serialization) and ADR-0005 (main-path scope) are unchanged.
- Each `l3sf dispatch <NN>` spawns exactly one `opencode run --agent l3sf-<role> --prompt <rendered>` subprocess (spec ID #11). The provider abstraction lives under `lib/engine/providers/`; a second backend is additive, never a prompt change.
- Backward compatibility for upstream projects: **none**. ADR-0002 is superseded; the migration is mechanical — drop the opencode primary agent and drive tickets via `l3sf` verbs (distribution remains copy-paste per ADR-0001).
- The primary-agent concept is gone from the bundle: `opencode.json` has no `default_agent`, and the pre-cut-over Orchestrator prompt survives only under `agents/.retired/` so older bundled copies remain auditable; `GLOSSARY.md`, `docs/spec.md`, and `AGENTS.md` were updated to the inverted layout.
- Inline CI flows through the same dispatch seam as every other transition: at `ready-for-ci` the `ci` role (audit actor `l3sf-orchestrator`, an engine-shell concern) returns a `ci_analysis` envelope routing T13 / T14 / T16 — the current-scope carrier for ADR-0005's inline CI. External CI integration stays deferred scope.