---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
iter: "1"
---

# Off-engine spec workflow bridge

Add two narrow tools (`l3sf_refine`, `l3sf_to_tickets`) to the partial read-only MCP bridge (`bin/l3sf-mcp.ts`) so a target repo's opencode session can author a durable `spec.md` + `issues/` without `l3sf tui` / `l3sf run --prompt` running. The on-engine auto-chain (`l3sf-to-spec` → `l3sf-refine` → `l3sf-research`) is unchanged. The bridge exposes a parallel path that does the same work deterministically using the bridge's existing research seams.

**Source:** plan/off-engine-spec-workflow-bridge.md

## Problem Statement

The bridge is correctly wired on target repos. The four chain skills (`l3sf-to-spec`, `l3sf-refine`, `l3sf-research`, `l3sf-to-tickets`) refuse the auto-chain off-engine because `skill_run` is not in the harness tool surface. The refusal is the off-engine skill contract firing — the design is correct, but it leaves target repos with grounded research (`context7_query`, gated `web_search`) and no way to drive a spec workflow. The CLI detour (`l3sf run --prompt`) works but is a real process-boundary friction, especially after a grilling session has produced all the decisions inline.

The fix is not to relax the precondition refusal (that would re-introduce the silent-degradation bug from `.scratch/qa-e2e-2026-10-11/bug-reports/01-engine-tool-surface-missing-off-engine.md`). The fix is to add a parallel off-engine path: two new tools in the bridge that do the work deterministically against the local workspace, calling into the engine's existing seam code for research and file I/O.

## Proposed Solution

A third tool category, `SPEC_WORKFLOW_TOOL_NAMES`, added to `lib/mcp/server.ts` alongside `READ_ONLY_TOOL_NAMES` and `STATE_MUTATING_TOOL_NAMES`. The category contains two tools:

- **`l3sf_refine`** reads `.scratch/<feature>/intent.md`, runs the research phase (calls `Context7Client.query` per `external_dependencies` entry, `BraveSearchClient.search` when the policy gate allows), and writes `.scratch/<feature>/spec.md` with the 18 sections, the `**Research:**` provenance stamp, the `**Source:**` chain pointer, and the `## Changelog` entry.
- **`l3sf_to_tickets`** reads `.scratch/<feature>/spec.md`, slices the `## Functional Requirements` and `## User Stories` sections into one ticket per item, and writes `.scratch/<feature>/issues/NN-<slug>.md` with upstream `**Status:** needs-triage` and `**Source:** spec.md`.

The chain skills (`l3sf-to-spec`, `l3sf-refine`, `l3sf-research`, `l3sf-to-tickets`) are byte-identical: their `Preconditions` and `Standalone contract` sections stay unchanged, the off-engine refusal still fires, and `tests/skills/off-engine-guard.test.ts` stays green. The bridge is a separate path, not a re-binding.

The state machine (`lib/state-machine.ts`) is unchanged. Tickets originated by `l3sf_to_tickets` carry upstream `**Status:** needs-triage` and enter the engine via `l3sf intake`, which re-shapes them into L3SF Canonical. A target repo with bridge-written `spec.md` and `issues/` still needs `l3sf run --prompt` or `l3sf tui` to drive implementation.

## Out of Scope

- **A target-local audit log.** The engine's `l3sf-refine` writes a `refine_analysis` envelope to the engine audit log. The bridge has no engine audit log. A target-local `.scratch/<feature>/audit.log` is a follow-up if the absence turns out to bite.
- **Re-binding the chain skills to the bridge tools** (relaxing the precondition check to allow the chain when the bridge tools are present). Rejected — the bridge is a separate path, not a re-host of the auto-chain.
- **Exposing the six state-mutating tools** (`apply_patch`, `create_commit`, `run_tests`, `run_typecheck`, `inspect_git_diff`, `write_todo`). The bridge stays read-only-plus-spec-workflow; mutating work still routes through the engine.
- **L3SF-runtime ticket shape from `l3sf_to_tickets`.** Tickets are upstream-shape (`**Status:** needs-triage` + `## Audit` empty). The `l3sf intake` re-shape is the engine's responsibility.
- **Refining the off-engine contract doc's existing "Precondition refusal" prose.** The new "Spec workflow tool" section is additive; the existing prose is correct and stays.
- **Daemonization of the bridge.** The bridge stays a per-session stdio subprocess matching the existing read-only model. Long-running engine mode is a separate, larger effort (tracked as open-question follow-on).

## User Stories

- As a target repo maintainer running opencode, I want to invoke a bridge tool that takes my `intent.md` and produces a durable `spec.md` with grounded research, so I do not have to leave the opencode session to run `l3sf run --prompt` for the spec phase.
- As a target repo maintainer, I want to slice a bridge-written `spec.md` into per-ticket files in the same session, so my opencode session can drive the work from `intent.md` → `spec.md` → `issues/` without any engine invocation.
- As a target repo maintainer, I want the chain skills to keep refusing the auto-chain off-engine, so the off-engine contract's safety guarantees (`skill_run` is engine-only, provenance is engine-stamped) are preserved.
- As a L3SF reviewer, I want the bridge's `tools/list` to be the union of three disjoint sets (read-only, spec-workflow, state-mutating-absent), so the partition invariant is testable and the contract test catches drift.

## Functional Requirements

- **FR-1** — `lib/mcp/server.ts` exports a new `SPEC_WORKFLOW_TOOL_NAMES` constant containing `l3sf_refine` and `l3sf_to_tickets`. The constant is the single source of truth for the new category.
- **FR-2** — `lib/spec-workflow/refine.ts` exports `runRefine({ feature, workspace, context7Client, braveClient, policyGate })`. It reads `intent.md`, parses the 18 section headings, runs the research phase, and writes `spec.md` with the durable form.
- **FR-3** — `lib/spec-workflow/to-tickets.ts` exports `runToTickets({ feature, workspace })`. It reads `spec.md`, slices the `## Functional Requirements` and `## User Stories` sections, and writes one ticket file per item with `**Status:** needs-triage` and `**Source:** spec.md`.
- **FR-4** — The bridge's `tools/list` response is the union of `READ_ONLY_TOOL_NAMES` ∪ `SPEC_WORKFLOW_TOOL_NAMES` ∪ `STATE_MUTATING_TOOL_NAMES` and covers every `TOOL_NAMES` entry. The three-set partition is asserted in `tests/mcp/server.test.ts`.
- **FR-5** — The `l3sf_refine` tool's input schema is `{ feature: string }` (Zod). The `l3sf_to_tickets` tool's input schema is `{ feature: string }` (Zod). Both refuse a missing `feature` with a typed `INVALID_PARAMS` JSON-RPC error.
- **FR-6** — `l3sf_refine` writes a `spec.md` that parses cleanly under `lib/refine-spec.ts:parseLocalSpec` — the same parser the engine's T06 fast-forward uses. This guarantees the bridge-written `spec.md` is engine-parseable when the user eventually drives `l3sf run --prompt` from the same target repo.
- **FR-7** — `l3sf_to_tickets` writes tickets in upstream shape (`**Status:** needs-triage`, `**Source:** spec.md`, AC checklist, `## Audit` empty). Ticket numbering starts at `01` and is zero-padded.

## Non-Functional Requirements

- **NFR-1** — The chain skills (`l3sf-to-spec`, `l3sf-refine`, `l3sf-research`, `l3sf-to-tickets`) are byte-identical. No code change in `skills/l3sf-*/SKILL.md`. The off-engine refusal is preserved.
- **NFR-2** — `tests/skills/off-engine-guard.test.ts` passes including the new assertion that the four chain skills still refuse the auto-chain off-engine.
- **NFR-3** — The bridge's `read_file`, `search_files`, `search_content`, `context7_query`, `web_search`, `list_artifacts`, `read_artifact` tools are unchanged. The seven read-only tools remain.
- **NFR-4** — `STATE_MUTATING_TOOL_NAMES` is unchanged. The six engine-mutating tools remain absent; a client naming one gets `ToolNotAvailableError`.
- **NFR-5** — `web_search` opt-in posture via `defaultPolicyGate` is unchanged. The new tools respect the gate; when `webSearch: false`, `web_search` calls are not made.
- **NFR-6** — The `**Source:**` chain convention (ADR-0018) is preserved. Tickets originated by `l3sf_to_tickets` point at `spec.md` (durable), not at `intent.md` (transient). The bridge-written `spec.md` carries `**Source:** plan/off-engine-spec-workflow-bridge.md`.
- **NFR-7** — Each ticket lands in its own commit. The commit messages follow the upstream `feat(<scope>): <intent>` shape (see commits `025fb9a`, `f7e72b8`).

## Testing Strategy

- **Unit tests** for `runRefine` and `runToTickets` in `tests/spec-workflow/{refine,to-tickets}.test.ts` (new). Each test uses an in-process seam override (fake `Context7Client`, fake `BraveSearchClient`, `LocalWorkspace` pointed at a `mkdtempSync` directory) — no subprocess spawn.
- **Integration tests** in `tests/mcp/server.test.ts` for the new `tools/call` shapes: `l3sf_refine` happy path, `l3sf_to_tickets` happy path, missing-`feature` refusal for both, three-set union assertion on `tools/list`.
- **Contract test** in `tests/skills/off-engine-guard.test.ts` asserting the four chain skills still refuse the auto-chain off-engine (regression pin for the silent-degradation fix).
- **Fixture** at `tests/spec-workflow/fixtures/intent-18-sections.md` and `tests/spec-workflow/fixtures/spec-with-2-frs-and-2-stories.md` for the unit and integration tests.
- **Coverage target** — full coverage of the new modules; the integration tests cover the new tool surface end-to-end.

## Testable Acceptance Criteria

- **AC-1 (Ticket 01)** — `l3sf_refine` is in `SPEC_WORKFLOW_TOOL_NAMES`, advertised in the bridge's `tools/list`, and writes a `spec.md` that parses cleanly under `parseLocalSpec`. The `**Research:**` provenance line is populated from the bridge's own context7 and web_search calls.
- **AC-2 (Ticket 01)** — `l3sf_refine` refuses `intent.md` with missing sections via a typed `MissingSectionsError` mapped to `INVALID_PARAMS`; `Context7Error` and `BraveSearchUnavailableError` map to `INTERNAL_ERROR` with the refusal message.
- **AC-3 (Ticket 01)** — The three-set union (`READ_ONLY` ∪ `SPEC_WORKFLOW` ∪ `STATE_MUTATING`) covers every `TOOL_NAMES` entry. `ToolNotAvailable` test still covers the six absent mutating tools.
- **AC-4 (Ticket 02)** — `l3sf_to_tickets` is in `SPEC_WORKFLOW_TOOL_NAMES`, advertised in `tools/list`, and writes one ticket per FR and per story with `**Status:** needs-triage` and `**Source:** spec.md`. Re-running the tool overwrites the existing `issues/` deterministically.
- **AC-5 (Ticket 02)** — `l3sf_to_tickets` refuses missing `spec.md` via a typed `SpecNotFoundError` mapped to `INVALID_PARAMS`.
- **AC-6 (Ticket 02)** — Tickets written by `l3sf_to_tickets` are acceptable as input to `l3sf intake` (re-shaped into L3SF Canonical at T01).
- **AC-7 (Ticket 03)** — A new ADR `docs/adr/0028-off-engine-spec-workflow-bridge.md` records the design decision. `docs/agents/off-engine-skill-contract.md` gains a "Spec workflow tool" section. `AGENTS.md` gains a one-line pointer to ADR-0028.
- **AC-8 (Ticket 03)** — `tests/skills/off-engine-guard.test.ts` adds (a) a regression pin that the four chain skills still refuse the auto-chain off-engine, and (b) an assertion that the bridge's `tools/list` includes `l3sf_refine` and `l3sf_to_tickets`.

## Edge Cases

- **`intent.md` with missing sections** — `runRefine` parses the 18 headings from `SPEC_SECTION_HEADINGS`, returns a typed `MissingSectionsError` naming the missing headings, mapped to `INVALID_PARAMS` in the bridge.
- **`spec.md` missing when `l3sf_to_tickets` is called** — `runToTickets` returns a typed `SpecNotFoundError` naming the missing path, mapped to `INVALID_PARAMS`.
- **Re-running `l3sf_to_tickets` over an existing `issues/`** — the slicing is deterministic; the existing files are overwritten in place. No ticket is duplicated.
- **`policyGate.allowsWebSearch() === false`** — `web_search` count in the `**Research:**` stamp is `0`; no `BraveSearchUnavailableError` is raised. The provenance line is honest about the absence.
- **`Context7Error` on a library lookup** — mapped to `INTERNAL_ERROR` with the underlying message. The bridge does not invent a `context7_id`; the provenance line shows the failure.
- **Workspace escape attempt** — `feature` containing `..` is refused by `LocalWorkspace.readFile` (existing seam) with `WorkspaceEscapeError` mapped to a typed JSON-RPC error.
- **Bridge process restart mid-write** — `spec.md` and `issues/NN-*.md` are written atomically via `writeFileSync` (or the seam's equivalent); partial files are not left on disk. Re-running the tool is safe.

## Error-Handling Requirements

- **EH-1** — `MissingSectionsError` carries the list of missing section headings. JSON-RPC response: `code: INVALID_PARAMS (-32602)`, `message: "intent.md is missing N sections"`, `data: { missing: [...] }`.
- **EH-2** — `SpecNotFoundError` carries the missing path. JSON-RPC response: `code: INVALID_PARAMS`, `message: "spec.md not found at <path>"`.
- **EH-3** — `Context7Error` and `BraveSearchUnavailableError` map to `INTERNAL_ERROR (-32603)` with the underlying message; the model's `tools/call` result has `isError: true` and a recoverable typed payload.
- **EH-4** — `WorkspaceEscapeError` maps to a typed JSON-RPC error with the escaped path. The bridge never reads or writes outside the workspace root.
- **EH-5** — `ToolNotAvailableError` for the six state-mutating tools: `code: -32603` (internal error), `message: "tool '<name>' is not available on the read-only MCP bridge; ..."`, `tool: <name>`.

## External Dependencies

- **`Context7Client`** (`lib/engine/seams/context7.ts`) — library research. The bridge calls `context7Client.query(library)` per `external_dependencies` entry in `intent.md`. The same seam the engine's `l3sf-research` subgraph uses.
- **`BraveSearchClient`** (`lib/engine/seams/web-search.ts`) — web search fallback when `context7_id === null` or the lookup is ambiguous. Gated by `defaultPolicyGate.allowsWebSearch()`. Returns `BraveSearchUnavailableError` when the API key is missing or the policy gate denies the call.
- **`LocalWorkspace`** (`lib/engine/seams/workspace/local.ts`) — read/write with workspace escape guard. The bridge reuses this seam; the workspace root defaults to `process.cwd()`.
- **`LocalArtifactStore`** (`lib/engine/seams/artifact-store/local.ts`) — used only for `read_artifact` (the bridge does not write artifacts in this cut).
- **`defaultPolicyGate`** (`lib/engine/seams/policy-gate.ts`) — the `webSearch` opt-in posture. The bridge loads it from `process.env.L3SF_POLICY` or falls through to `defaultPolicyGate({})`.
- **`Zod`** (already a project dep) — the input schemas for the new tools.
- **No new npm dependencies.** The bridge reuses existing seam code; no new packages.

## Codebase Anchors

- `lib/mcp/server.ts:53` — `MCP_SERVER_NAME` constant (stays "l3sf").
- `lib/mcp/server.ts:58-66` — `READ_ONLY_TOOL_NAMES` (unchanged).
- `lib/mcp/server.ts:74-82` — `STATE_MUTATING_TOOL_NAMES` (unchanged; six tools remain absent).
- `lib/mcp/server.ts:316-531` — `createMcpServer` factory; the new tools are added in `callTool`'s switch alongside the read-only tools.
- `lib/mcp/server.ts:199-213` — `buildAdvertisedTools`; iterates `READ_ONLY_TOOL_NAMES`; the new category is added to the iteration.
- `lib/refine-analysis.ts:131-150` — `SPEC_SECTION_HEADINGS` (the 18 canonical headings). The bridge parses these from `intent.md` to verify completeness.
- `lib/refine-analysis.ts:51-71` — `ChangelogEntry` interface. The bridge writes one entry per `l3sf_refine` call.
- `lib/refine-analysis.ts:74-80` — `ChangelogResearchProvenance` (`context7_queries`, `web_searches`, `codebase_anchors`). The bridge populates these from the actual call counts.
- `lib/refine-analysis.ts:152-167` — `RefineAnalysis` envelope. The bridge's `RefineResult` shape is a structural subset.
- `lib/refine-spec.ts` — `parseLocalSpec` parser (imported by the engine's T06 fast-forward; the bridge-written `spec.md` must parse cleanly here).
- `skills/l3sf-{to-spec,refine,research,to-tickets}/SKILL.md` — the four chain skills. **No change.** The off-engine refusal stays.
- `tests/skills/off-engine-guard.test.ts` — the precondition-guard regression tests. **Gains** an assertion that the new bridge tools are present in `tools/list` and the four chain skills still refuse.
- `tests/mcp/server.test.ts` — the bridge's contract tests. **Gains** the three-set union assertion, the new tool happy-path tests, and the missing-`feature` refusal tests.
- `docs/agents/off-engine-skill-contract.md` — gains a "Spec workflow tool" section.
- `docs/adr/` — new ADR `0028-off-engine-spec-workflow-bridge.md` lands here.

## Data and Migration Considerations

- **No schema migration.** The bridge writes `spec.md` and `issues/NN-*.md` in the existing on-disk shapes; existing readers parse them unchanged.
- **No new constants in the engine's persisted state.** `SPEC_WORKFLOW_TOOL_NAMES` is a new constant in `lib/mcp/server.ts`; it is not persisted anywhere.
- **No audit log changes.** The bridge does not write to the engine's audit log (there is no engine audit log on a target repo). A target-local audit log is a follow-up if needed.
- **Idempotent re-runs.** `l3sf_refine` over an existing `spec.md` overwrites in place. `l3sf_to_tickets` over an existing `issues/` overwrites the same numbered files in place. No `01-...` becomes `02-...`; the numbering is stable.

## Security and Privacy Considerations

- **Workspace escape guard.** `LocalWorkspace` refuses paths that resolve outside the workspace root. The bridge reuses this seam; the `feature` parameter is checked before any read or write.
- **No state mutation.** The bridge writes only `spec.md` and `issues/NN-*.md` inside `.scratch/<feature>/`. It does not call `apply_patch`, `create_commit`, `run_tests`, `run_typecheck`, or any other state-mutating tool.
- **Web search opt-in posture.** `web_search` is gated by `defaultPolicyGate.allowsWebSearch()`. The policy gate loads from `process.env.L3SF_POLICY` or falls through to `defaultPolicyGate({})` (opt-in default). The bridge never invokes `web_search` via harness-native tooling — only through the engine's `BraveSearchClient` seam.
- **MCP protocol safety.** The bridge's `tools/list` advertises exactly the two new tools; the six state-mutating tools are absent. A client that names one gets a typed `ToolNotAvailableError` and no engine subgraph runs.

## Observability Requirements

- **Bridge stderr logging.** The new tools log to stderr in the same shape as the existing read-only tools: `[l3sf-mcp] level: message` (`lib/mcp/server.ts:21-31`). Stderr is the diagnostic channel; OpenCode captures it.
- **No new audit log entries.** The bridge does not write to the engine's audit log. A target-local audit log (`.scratch/<feature>/audit.log`, one JSON line per bridge call) is a follow-up if needed.
- **Provenance stamp.** Each `l3sf_refine` call writes a `**Research:** context7=N queries, web_search=N queries, anchors=N` line into `spec.md`. The stamp is the audit trail for the research phase on a target repo.
- **Envelope return shape.** Each `l3sf_refine` call returns a typed `RefineResult` (`{ spec_path, spec_version, acceptance_criteria_version, research: { context7_queries, web_searches, codebase_anchors } }`). The model's `tools/call` result includes this shape in the text content block.

## Rollback Considerations

- **Revert `lib/mcp/server.ts`.** The new `SPEC_WORKFLOW_TOOL_NAMES` constant and the two new tool cases in `callTool` are additive. Reverting the file returns the bridge to its pre-change shape with the read-only surface intact.
- **Revert `lib/spec-workflow/`.** The new `refine.ts` and `to-tickets.ts` modules are isolated; removing the directory and the import in `lib/mcp/server.ts` is a clean revert.
- **Revert `docs/adr/0028-*.md`.** The new ADR is informational; removing it does not affect runtime behavior.
- **Revert `docs/agents/off-engine-skill-contract.md`.** The new "Spec workflow tool" section is additive; removing it returns the doc to its pre-change shape.
- **Revert `tests/spec-workflow/`.** The new test directory is isolated; removing it returns the test suite to its pre-change shape.
- **No data loss.** The bridge writes `spec.md` and `issues/NN-*.md` on the target repo; reverts do not delete these. A user who wants to clean up after a revert runs `rm -rf .scratch/off-engine-spec-workflow-bridge/` on the target repo.
- **No backwards-incompatible changes.** The pre-change read-only surface is unchanged; `STATE_MUTATING_TOOL_NAMES` is unchanged; the four chain skills' refusal behavior is unchanged.

## Applicable ADRs

- **ADR-0001** (distribution copy-paste rule) — relevant. The off-engine use case is the original motivation for the silent-degradation bug fix; the bridge is the targeted workaround that does not violate ADR-0001.
- **ADR-0017** (research phase as a sub-skill) — relevant. The bridge reuses the engine's `Context7Client` and `BraveSearchClient` seams and follows ADR-0017's research-artifact shape by hand (the bridge is not a sub-skill).
- **ADR-0018** (thin-ticket source pointer) — relevant. The bridge's `**Source:**` chain convention is `**Source:** plan/off-engine-spec-workflow-bridge.md` on `spec.md` and `**Source:** spec.md` on each ticket. The T06 fast-forward can pick up the bridge-written `spec.md` on the next `l3sf run --prompt`.
- **ADR-0020** (spec.md rename + auto-chain fast-forward) — relevant. The on-engine auto-chain is unchanged; the bridge is a parallel off-engine path that produces an engine-parseable `spec.md`. The T06 fast-forward per ADR-0020 still works.
- **ADR-0025** (per-ticket `Policy:` field for auto-merge and auto-approve) — relevant context, not directly modified. The bridge does not write tickets with `Policy:`; that is the engine's responsibility via `l3sf policy apply`.

## Open Questions

- **Should the bridge's `l3sf_to_tickets` support a L3SF-runtime ticket shape as an opt-in?** A user might want tickets shaped for the L3SF pipeline (with `## Audit`, L3SF Canonical `Status:`) without going through `l3sf intake`. The clean answer is no — `l3sf intake` is the canonical re-shape path, and the bridge stays upstream-shaped. If a follow-up needs the runtime shape, the tool gains a `runtime: boolean` flag and a L3SF-runtime path. **Defer to a follow-up ticket.**
- **Should the bridge write a target-local audit log (`.scratch/<feature>/audit.log`)?** The absence is a real gap; the engine's audit log is the source of truth on-engine, and an off-engine equivalent would let `l3sf intake` reconcile the bridge's work into the engine's log on the next `l3sf run --prompt`. **Defer to a follow-up ticket**; the gap is small and the bridge is correct without it.
- **Should `l3sf_refine` run an LLM call to populate the spec body, or write the 18 sections as TBDs?** The current decision is the LLM-free deterministic path: sections are lifted from `intent.md` as-is, the research phase populates the four research sections (`External Dependencies`, `Codebase Anchors`, `Proposed Solution`, `Applicable ADRs`) with grounded content, and the rest of the sections pass through. **No LLM call in the bridge.** If a future ticket wants an LLM-written `spec.md` body, that's a separate scope.
- **Should the bridge support multi-feature workflows (a single `l3sf_refine` call writing `spec.md` for multiple `<feature>` slugs)?** The current design is one feature per call. Multi-feature workflows are out of scope; users run the tool N times.
- **Should the `l3sf_refine` tool accept a `path` parameter (the full path to `intent.md`) instead of a `feature` slug?** The current design is the feature slug; the path is derived as `.scratch/<feature>/intent.md`. A `path` parameter would let the user run the tool from a non-standard location, but the convention is "feature slugs land under `.scratch/<feature>/`." **No `path` parameter.**

## Changelog

### [1.0.0] 2026-10-12

- **Spec version:** 1.0.0
- **Acceptance criteria version:** 1.0.0
- **Trigger:** T06 initial spec
- **Summary:** Initial spec for the off-engine spec workflow bridge. Adds two narrow tools (`l3sf_refine`, `l3sf_to_tickets`) to the partial read-only MCP bridge so a target repo's opencode session can author a durable `spec.md` + `issues/` without `l3sf tui` / `l3sf run --prompt` running. The on-engine auto-chain is unchanged; the chain skills' off-engine refusal is preserved.
- **Affected sections:** all
