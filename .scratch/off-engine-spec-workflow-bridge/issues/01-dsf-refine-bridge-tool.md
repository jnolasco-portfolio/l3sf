# 01: `dsf_refine` bridge tool

**What to build:** A new module `lib/spec-workflow/refine.ts` exports `runRefine({ feature, workspace, context7Client, braveClient, policyGate })` that reads `.scratch/<feature>/intent.md`, parses the 18 section headings from `SPEC_SECTION_HEADINGS`, runs the research phase (calling `Context7Client.query` per `external_dependencies` entry and `BraveSearchClient.search` when `policyGate.allowsWebSearch()`), and writes `.scratch/<feature>/spec.md` with the 18 sections, the `**Research:**` provenance stamp, the `**Source:**` chain pointer, and the `## Changelog` entry. `lib/mcp/server.ts` exposes this as the `dsf_refine` MCP tool with a Zod schema `{ feature: string }`. The tool is added to a new `SPEC_WORKFLOW_TOOL_NAMES` exported set alongside `READ_ONLY_TOOL_NAMES` and `STATE_MUTATING_TOOL_NAMES`. From the user's perspective: an opencode session against a target repo can run `dsf_refine` on a hand-written or dsf-to-spec-written `intent.md` and get a durable `spec.md` on disk with grounded research, without leaving the opencode session.

**Source:** /home/jnolasco/.opencode/plan/off-engine-spec-workflow-bridge.md
**Source spec:** .scratch/off-engine-spec-workflow-bridge/spec.md
**Research:** context7=0, web_search=0, anchors=lib/mcp/server.ts, lib/refine-analysis.ts, lib/refine-spec.ts, lib/engine/seams/{context7,web-search,workspace/local,artifact-store/local,policy-gate}.ts, tests/mcp/server.test.ts, tests/skills/off-engine-guard.test.ts
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0001, ADR-0017, ADR-0018, ADR-0020
**Blocked by:** None (can start immediately)

Status: needs-triage

- [ ] `lib/spec-workflow/refine.ts` (new) exports `runRefine({ feature, workspace, context7Client, braveClient, policyGate })` that reads `.scratch/<feature>/intent.md`, parses the 18 section headings, runs the research phase, and writes `.scratch/<feature>/spec.md`.
- [ ] The written `spec.md` parses cleanly under `lib/refine-spec.ts:parseLocalSpec` (the same parser the engine's T06 fast-forward uses).
- [ ] The `**Research:**` provenance line is populated from the bridge's own context7 and web_search call counts (`context7_queries`, `web_searches`, `codebase_anchors`).
- [ ] The `**Source:**` chain pointer in `spec.md` references the durable source (the plan or `intent.md` per ADR-0018).
- [ ] The `## Changelog` section in `spec.md` carries one entry per `dsf_refine` call (`spec_version: "1.0.0"`, `trigger: "off-engine bridge"`).
- [ ] `lib/mcp/server.ts` exports a new `SPEC_WORKFLOW_TOOL_NAMES` constant containing `dsf_refine` (and `dsf_to_tickets` in ticket 02).
- [ ] The `dsf_refine` tool's input schema is `{ feature: string }` (Zod). Missing `feature` is a typed `INVALID_PARAMS` JSON-RPC error.
- [ ] The `callTool` switch in `lib/mcp/server.ts` handles the `dsf_refine` case, calling `runRefine` with seam dependencies constructed in the same shape as the read-only tools.
- [ ] Error mapping: `MissingSectionsError` → `INVALID_PARAMS` with the missing section list; `Context7Error` and `BraveSearchUnavailableError` → `INTERNAL_ERROR` with the underlying message; `WorkspaceEscapeError` → typed error with the escaped path.
- [ ] `tests/spec-workflow/refine.test.ts` (new) covers the happy path, missing-sections path, research-disabled path (no web_search calls), workspace-escape path, and typed-error paths.
- [ ] `tests/mcp/server.test.ts` adds: the three-set union assertion (`READ_ONLY` ∪ `SPEC_WORKFLOW` ∪ `STATE_MUTATING`) covers every `TOOL_NAMES` entry; `dsf_refine` happy-path test (typed `RefineResult` shape); `dsf_refine` missing-`feature` refusal test.
- [ ] The `**Status:**` line stays at `needs-triage` after the implementation lands (this ticket is upstream-shape; the engine re-shapes via `dsf intake` on next dispatch).

## Audit
