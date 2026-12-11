---
status: accepted
---

# Off-engine spec workflow bridge: third MCP tool set, two tools, no state machine change

The MCP bridge (`bin/l3sf-mcp.ts`, `lib/mcp/server.ts`) gains a third tool set — `SPEC_WORKFLOW_TOOL_NAMES = ["l3sf_refine", "l3sf_to_tickets"]` — alongside the existing `READ_ONLY_TOOL_NAMES` and `STATE_MUTATING_TOOL_NAMES`. The bridge writes `spec.md` and per-ticket files off-engine; it does not transition engine state, does not touch the audit log, and does not relax the engine's precondition guard.

## Context

The off-engine path (opencode against a target repo, no `l3sf run` / `l3sf tui` reachable) cannot invoke `skill_run`. Four chain skills — `l3sf-to-spec`, `l3sf-refine`, `l3sf-research`, `l3sf-to-tickets` — therefore reduce to their off-engine contract: write `intent.md`, refuse the auto-chain; skip the research phase, refuse to produce `spec.md`; return null provenance, never call `web_search`; do the slicing heuristically without engine provenance. See `docs/agents/off-engine-skill-contract.md` and the parent bug report at `.scratch/qa-e2e-2026-10-11/bug-reports/01-engine-tool-surface-missing-off-engine.md` (in commit `18195a4` history).

The friction this causes for a typical off-engine workflow:

- A user finishes `/l3sf-grill-with-docs`, has a refined conversation, and wants to land `intent.md` + `spec.md` + tickets in one session. The chain refuses to do anything past `intent.md`. The user has to `Ctrl-C` and run `l3sf tui` or `l3sf run --prompt` to land the durable spec.
- Even after `l3sf-to-spec` writes `intent.md`, the user cannot refine or slice off-engine. They have to switch to the engine's `TUI` mid-flow.

The original fix shape was a *full* bridge that re-hosts `skill_run` and re-implements the envelope/audit/state-machine path. That re-introduces the silent-degradation bug the bridge was designed to prevent: an off-engine caller who names a state-mutating tool sees the same `ToolNotAvailable` it sees today, not a state transition. Re-hosting `skill_run` would let those callers drive the engine from outside `l3sf tui` / `l3sf run --prompt`, exactly the surface that landed the `f7e72b8` precondition guard.

## Decision

### 1. A third tool set on the MCP bridge

`SPEC_WORKFLOW_TOOL_NAMES` is exported from `lib/mcp/server.ts` alongside `READ_ONLY_TOOL_NAMES` and `STATE_MUTATING_TOOL_NAMES`. The three sets are disjoint and partition the engine's `TOOL_NAMES`; `tests/mcp/server.test.ts` asserts the union property. The bridge's `tools/list` advertises the union of `READ_ONLY_TOOL_NAMES` and `SPEC_WORKFLOW_TOOL_NAMES`; `STATE_MUTATING_TOOL_NAMES` remains deliberately absent.

### 2. Two tools

- **`l3sf_refine`** — reads `.scratch/<feature>/intent.md`, lifts the 18 canonical sections from `SPEC_SECTION_HEADINGS`, runs the research phase (context7 per `external_dependencies` entry, brave_search when `policyGate.allow({ tool: "web_search" })` resolves to allow), and writes `.scratch/<feature>/spec.md` with the 18 sections, the `**Research:**` provenance stamp, the `**Source:**` chain pointer, and a `## Changelog` entry. The written spec parses under `lib/refine-spec.ts:parseRefineSpec` — the same parser the engine's T06 fast-forward uses.
- **`l3sf_to_tickets`** — reads `.scratch/<feature>/spec.md`, parses `## Functional Requirements` and `## User Stories`, and writes one upstream-shape ticket per item at `.scratch/<feature>/issues/NN-<slug>.md`, numbered from `01` in document order. Each ticket carries `**Status:** needs-triage`, `**Source:** <spec.md>`, a body excerpt, and an empty `## Audit` anchor. Re-runs are deterministic.

### 3. No audit log, no state machine change, no precondition relaxation

- The bridge does not append to any `## Audit` section. The tickets it writes carry an empty `## Audit` heading as the durable anchor for the engine to populate at T01.
- The bridge does not transition engine state. Tickets it writes arrive at `needs-triage` and enter the canonical pipeline via `l3sf intake` unchanged.
- The bridge does not relax the engine's precondition guard. `l3sf run --prompt` and `l3sf tui` remain the only paths to drive `skill_run` / `apply_patch` / `create_commit`. The chain skills continue to refuse the auto-chain off-engine.

### 4. Tool surface stays read-only + spec-workflow

`STATE_MUTATING_TOOL_NAMES` is unchanged. `bin/l3sf-mcp.ts` continues to advertise only the read-only + spec-workflow union. A client that names a state-mutating tool gets the same typed `ToolNotAvailable` it got before this ADR.

### 5. Spec-workflow tool errors are typed

`lib/mcp/server.ts:encodeCallResult` maps each spec-workflow failure mode to a JSON-RPC error envelope with a stable `error` discriminator:

- `MissingIntent` — `.scratch/<feature>/intent.md` is absent or empty. Maps to a typed result so the model can recover (run `/l3sf-to-spec` first, or hand-author the intent).
- `MissingSections` — `intent.md` is missing one or more of the 18 canonical section headings. Includes the full missing-element list so the model can prompt the user for the gaps.
- `SpecNotFound` — `.scratch/<feature>/spec.md` is absent. The error names the path; `l3sf_to_tickets` refuses to invent tickets from nothing.
- `BraveSearchUnavailable` — surfaced when `policyGate.allow({ tool: "web_search" })` allows but the seam cannot authenticate. The bridge does not silently degrade; it returns the typed error and the model can fall back to a context7-only provenance.

## Considered options

### Full bridge: re-host `skill_run`

The "full bridge" option re-implements the envelope / audit / state-machine path on top of the MCP bridge. A model in an off-engine session calls `skill_run` and the bridge dispatches the engine's T06, T11, etc. as if it were `l3sf tui`.

Rejected because:

- It re-introduces the silent-degradation bug the partial bridge landed to prevent. The whole point of `f7e72b8`'s precondition guard is that an off-engine caller cannot transition state without going through the engine's audit path. Re-hosting `skill_run` is a quieter way to do exactly that.
- It duplicates the engine's audit/provenance writers. The bridge would need to maintain its own `audit_heading_missing` / `intake.already_in_flight` / `regenerateAcceptanceChecklist` logic, or call back into the engine anyway.
- The `l3sf run --prompt` verb already exists for one-shot prompts. The off-engine friction is specifically the *chain* skills (`l3sf-to-spec`, `l3sf-refine`, `l3sf-to-tickets`), not the intake path. A two-tool bridge addresses the friction without re-hosting the engine.

### No chain skills in target repos

The "abandon the off-engine chain skills" option removes `l3sf-to-spec` / `l3sf-refine` / `l3sf-research` / `l3sf-to-tickets` from target repos and requires users to drive them via `l3sf tui` exclusively.

Rejected because:

- It abandons the off-engine workflow entirely. A user on a target repo would have to leave their opencode session to do anything past `intent.md`.
- The off-engine contract for the chain skills is intentional and load-bearing. It documents what *doesn't* happen off-engine; removing the skills removes the contract.

### Lazy daemon: long-running engine with full tool surface

The "lazy daemon" option forks a long-running `l3sf-engine` daemon that exposes a second MCP surface with the full tool set (including `skill_run`), plus lease-based ticket ownership and precondition relaxation for daemon callers.

Rejected *for this ADR* because:

- It is a separate, larger effort. The lease semantics, the precondition-guard relaxation, the daemon lifecycle, and the `auto_approve_implement` ADR-0025 follow-on all need to land before this is a real answer.
- The two-tool bridge covers the *highest-value* off-engine pain (write `spec.md` and tickets) without needing any of that plumbing.

A lazy daemon may be the right answer for *richer* off-engine workflows (driving a T08 approval gate from an opencode session, for example), but it is not the right answer for "I just want to land my refined spec and tickets in this session." Ticket 02 of the daemonization roadmap (`bin/l3sf-engine.ts` long-running mode) is the natural follow-on if the two-tool bridge proves too narrow.

## Consequences

- The chain skills continue to refuse the auto-chain off-engine. The contract pin in `tests/skills/off-engine-guard.test.ts` is a regression guard: a future change that silently relaxes the chain-skill refusal would break the off-engine contract this ADR preserves.
- The bridge gains a new contract test. `tests/mcp/server.test.ts` asserts the three-set union covers `TOOL_NAMES ∪ SPEC_WORKFLOW_TOOL_NAMES` and that the bridge's `tools/list` advertises `l3sf_refine` and `l3sf_to_tickets`. The contract pin catches a future change that drops a spec-workflow tool from the advertised set without removing the body, or vice-versa.
- The bridge does not transition engine state. Tickets it writes are parseable by `l3sf intake` unchanged; a follow-up `l3sf run --prompt` (or `l3sf tui`) drives them through the canonical pipeline.
- The target-local audit log is a follow-up. The bridge writes `spec.md` and ticket files but does not maintain a per-feature audit log on the target repo; the engine's audit log (under `.artifacts/`) is the only one. If a future ticket asks for a per-feature target-repo audit log, it lands separately — re-using this ADR's design but adding the audit-writer seam.
- Off-engine users land their refined spec and tickets in a single opencode session. They no longer have to `Ctrl-C` mid-flow and switch to `l3sf tui` / `l3sf run --prompt` to refine or slice.

## Reference

- `lib/spec-workflow/refine.ts` — `runRefine({ feature, workspace, context7Client, braveSearchClient, policyGate })`
- `lib/spec-workflow/to-tickets.ts` — `runToTickets({ feature, workspace })`
- `lib/mcp/server.ts` — `SPEC_WORKFLOW_TOOL_NAMES`, `SpecWorkflowToolNotYetImplementedError`, error mapping for `MissingIntent` / `MissingSections` / `SpecNotFound`
- `tests/spec-workflow/refine.test.ts` — happy path, missing-sections, research-disabled, workspace-escape, idempotent re-run
- `tests/spec-workflow/to-tickets.test.ts` — happy path, missing-spec, idempotent re-run
- `tests/mcp/server.test.ts` — three-set union, `l3sf_refine` and `l3sf_to_tickets` happy paths and typed-error refusals
- `tests/skills/off-engine-guard.test.ts` — chain-skill refusal pin, tools/list inclusion of `l3sf_refine` and `l3sf_to_tickets`
- `docs/agents/off-engine-skill-contract.md` — updated "Spec workflow tool" section