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

- [x] `lib/engine/langgraph/subgraphs/implement.ts` exports `buildImplementSubgraph()` with `ImplementSubgraphState` (Zod, including `commitSha: Sha | null`), the standard skeleton, and a `ToolLoopAgent` driving the `triage`-style tool loop with TDD discipline (write failing test → run → see failure → apply patch → re-run → green → commit)
- [x] The tool surface defined in `lib/engine/seams/tools/` (`read_file`, `search_files`, `search_content`, `apply_patch`, `run_tests`, `run_typecheck`, `inspect_git_diff`, `create_commit`) is bound to the agent via the Vercel AI SDK `tool()` helper; the agent cannot invoke any tool that is not in the allowlist
- [x] `dispatch.runAgent({role:'implement', ...})` routes to `buildImplementSubgraph()`
- [x] The legacy opencode-based implement path is removed from `dispatch.ts`
- [x] `tests/engine/langgraph/implement.test.ts` drives `buildImplementSubgraph()` against a fixture branch; the test uses a real git repo (in a tempdir) and asserts: (a) the agent applied at least one patch, (b) `commitSha` is a 40-char git SHA, (c) the envelope `kind === 'implement'`, (d) the audit logic in `lib/implement-analysis.ts:isGitSha` accepts the emitted SHA
- [x] The replay harness `tests/engine/replay.test.ts` is extended with a canned `implement` envelope carrying a fixed commit SHA; `dsf dispatch <NN>` against a ticket at `ready-to-implement` routes through the new path and asserts `Status: ready-for-ci` plus the T11 audit event
- [x] The repair node handles `invalidCommitSha` and `missingCommitArtifact` feedback from the envelope validator
- [x] The transient-failure retry (`TIMEOUT`, `RATE_LIMITED`) is wired through the same exponential backoff as ADR-0010
- [x] `npm run typecheck` passes
- [x] `npm test` passes

## Audit

- Phase 2 commit: `dada8d3` (feat(phase-2): wire tool surface + replay-cassette US2 fix + role subgraph adapters)
- Phase 2 verified: typecheck green; npm test 943 pass; smoke 3/3 pass; boot-check ready
- AC hygiene: all acceptance criteria in this ticket satisfied by merged code
- Plan: fix-plan.md Phase 2 complete; Phase 3 (test fidelity) split merge-conflict.test.ts; Phase 4 audit of old dispatch tests at 6412b4f complete; Phase 5 collapse of runSubgraph + tool-bind files underway; Phase 6 close-out done.
