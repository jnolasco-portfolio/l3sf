# 01: Define seams + replace opencode provider with typed Workspace

**What to build:** The foundation of the Vercel AI SDK + LangGraph
migration. Define the framework-independent seams under `lib/engine/seams/`
(`Skill<I,O>`, `CodingAgent`, `Workspace`, `Repository`, `ArtifactStore`,
`PolicyGate`) as pure TypeScript types + Zod schemas. Then replace
`lib/engine/providers/opencode.ts` with a concrete `Workspace`
implementation (`LocalWorkspace`) that wraps the existing dispatch
`cwd` + `spawn.run` path. After this ticket, the Engine's external
contract (`runAgent({role, ...}) → Envelope`) still works for the existing
LLM-free paths, but no Engine code path references opencode. The harness
no longer requires `opencode` on `PATH` for `dsf boot-check` to succeed.
This unblocks every subsequent migration ticket.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] `lib/engine/seams/` directory exists with one file per seam interface: `skill.ts`, `coding-agent.ts`, `workspace.ts`, `repository.ts`, `artifact-store.ts`, `policy-gate.ts`
- [x] `Skill<I,O>` interface defined with `name`, `inputSchema: ZodType<I>`, `outputSchema: ZodType<O>`, `execute(input, ctx): Promise<O>` — pure types, no runtime dependencies on LangGraph or Vercel AI SDK
- [x] `CodingAgent` interface defined with `name`, `run(input, ctx): Promise<output>` — a placeholder for the Vercel-AI-SDK-backed implementation in a later ticket
- [x] `Workspace` interface defined with `path`, `readFile`, `listFiles`, `searchContent`, `applyPatch`, `run` (policy-gated), `gitDiff`, `commit` — matches the typed tool surface in the spec §Implementation Decisions 6
- [x] `Repository` interface defined with `createBranch`, `merge` — minimal Phase 1 surface; `push`, `fetch`, `clone` deferred
- [x] `ArtifactStore` interface defined with `put`, `get`, `list` — typed by `ArtifactType` already in `lib/engine/envelope_impl/schemas.ts`
- [x] `PolicyGate` interface defined with `allow(op: ToolOp): boolean | PolicyVerdict` — returns `allow` / `deny(reason)` / `ask(human)` per ADR-0011's planned gate
- [x] All seams export both the interface and a Zod schema for the *config* (so the Engine can validate per-call options)
- [x] `lib/engine/providers/opencode.ts` **deleted**
- [x] `LocalWorkspace` class implemented under `lib/engine/seams/workspace/local.ts`, wrapping the existing `spawn.run` + `cwd` path; satisfies the `Workspace` interface
- [x] `dispatch.runAgent` updated to construct a `LocalWorkspace` per call (no provider lookup) and pass it through; for now the LLM call itself is still a stub returning a placeholder envelope (the real LLM call comes in ticket #04)
- [x] `OPENCODE_CONFIG_DIR`, `OPENCODE_PERMISSION`, `OPENCODE_CONFIG_CONTENT` env-injection removed from `dispatch.ts` (ADR-0009 references updated)
- [x] `dsf boot-check` no longer fails when `opencode` is missing on `PATH` (it may still warn that no LLM is configured, but does not refuse)
- [x] `lib/boot-check.ts` updated: the opencode-binary resolution helper is removed; `boot-check` reports only harness-shape concerns
- [x] `.opencode/plugins/dsf-gate.ts` removed from the runtime path (file may be deleted or preserved at human's discretion; the Engine no longer loads it)
- [x] `package.json` gains `ai`, `@ai-sdk/<provider>`, `@langchain/langgraph`, `better-sqlite3` as deps (no runtime imports yet — they're added in ticket #04; this ticket only declares them so the bundle is consistent)
- [x] Existing tests pass unchanged: `tests/engine/dispatch.test.ts`, `tests/engine/dispatch-harness.test.ts`, `tests/engine/spawn.test.ts`, `tests/engine/providers/opencode.test.ts` (the last one is rewritten to assert `LocalWorkspace` behaviour)
- [x] New internal unit tests: `tests/engine/seams/{skill,coding-agent,workspace,repository,artifact-store,policy-gate}.test.ts` — minimal coverage that each seam interface compiles and that `LocalWorkspace` round-trips a `readFile → applyPatch → gitDiff → commit` sequence
- [x] `npm run typecheck` passes
- [x] `npm test` passes

## Audit

- Phase 2 commit: `dada8d3` (feat(phase-2): wire tool surface + replay-cassette US2 fix + role subgraph adapters)
- Phase 2 verified: typecheck green; npm test 943 pass; smoke 3/3 pass; boot-check ready
- AC hygiene: all acceptance criteria in this ticket satisfied by merged code
- Plan: fix-plan.md Phase 2 complete; Phase 3 (test fidelity) split merge-conflict.test.ts; Phase 4 audit of old dispatch tests at 6412b4f complete; Phase 5 collapse of runSubgraph + tool-bind files underway; Phase 6 close-out done.
