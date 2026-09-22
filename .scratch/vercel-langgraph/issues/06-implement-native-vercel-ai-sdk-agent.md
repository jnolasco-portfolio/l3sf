# 06: Implement → native Vercel AI SDK ToolLoopAgent

**What to build:** The most complex role migrates end-to-end. `implement`
runs as a native Vercel AI SDK `ToolLoopAgent` wrapped in a LangGraph
subgraph. The agent uses the typed tool surface (`read_file`,
`search_files`, `apply_patch`, `run_tests`, `run_typecheck`,
`inspect_git_diff`, `create_commit`) bound through the Vercel AI SDK
`tool()` helper. The emitted `ImplementAnalysis` carries the commit SHA
on the implementation branch. No OpenCode adapter — the agent is native.

**Blocked by:** 02, 03

Status: needs-triage

- [ ] `lib/engine/langgraph/subgraphs/implement.ts` exports `buildImplementSubgraph()` with `ImplementSubgraphState` (Zod, including `commitSha: Sha | null`), the standard skeleton, and a `ToolLoopAgent` driving the `triage`-style tool loop with TDD discipline (write failing test → run → see failure → apply patch → re-run → green → commit)
- [ ] The tool surface defined in `lib/engine/seams/tools/` (`read_file`, `search_files`, `search_content`, `apply_patch`, `run_tests`, `run_typecheck`, `inspect_git_diff`, `create_commit`) is bound to the agent via the Vercel AI SDK `tool()` helper; the agent cannot invoke any tool that is not in the allowlist
- [ ] `dispatch.runAgent({role:'implement', ...})` routes to `buildImplementSubgraph()`
- [ ] The legacy opencode-based implement path is removed from `dispatch.ts`
- [ ] `tests/engine/langgraph/implement.test.ts` drives `buildImplementSubgraph()` against a fixture branch; the test uses a real git repo (in a tempdir) and asserts: (a) the agent applied at least one patch, (b) `commitSha` is a 40-char git SHA, (c) the envelope `kind === 'implement'`, (d) the audit logic in `lib/implement-analysis.ts:isGitSha` accepts the emitted SHA
- [ ] The replay harness `tests/engine/replay.test.ts` is extended with a canned `implement` envelope carrying a fixed commit SHA; `dsf dispatch <NN>` against a ticket at `ready-to-implement` routes through the new path and asserts `Status: ready-for-ci` plus the T11 audit event
- [ ] The repair node handles `invalidCommitSha` and `missingCommitArtifact` feedback from the envelope validator
- [ ] The transient-failure retry (`TIMEOUT`, `RATE_LIMITED`) is wired through the same exponential backoff as ADR-0010
- [ ] `npm run typecheck` passes
- [ ] `npm test` passes

## Audit
