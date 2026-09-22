# 12: Per-tool policy gates + WorktreeWorkspace

**What to build:** Two cross-cutting hardening passes applied uniformly
across every LangGraph subgraph. First, every tool defined in
`lib/engine/seams/tools/` is wrapped with a `PolicyGate` that enforces
allowlisted commands, paths, sizes, and durations — **no agent path can
execute an unrestricted shell**. Second, the `Workspace` abstraction gets
a `WorktreeWorkspace` implementation that operates inside a per-ticket git
worktree so that `applyPatch` and `createCommit` cannot write outside the
ticket's working tree without an explicit per-ticket policy override.

**Blocked by:** 02, 04

Status: needs-triage

- [ ] `lib/engine/seams/policy-gate.ts` exports a default `PolicyGate` instance configured from `dsf.config.json` `policy` section, with allowlists for `run` commands (e.g. only `npm test`, `npm run typecheck`, `node`, `tsx`), path prefixes, output sizes, and durations
- [ ] Every tool in `lib/engine/seams/tools/` is wrapped via `policyGate.guard(tool.execute)`: a denied call throws a typed `PolicyDenied` error and the subgraph's tool-loop converts it to a user-visible tool error message (so the agent can recover, not retry the same call forever)
- [ ] `lib/engine/seams/workspace/worktree.ts` exports `WorktreeWorkspace` implementing `Workspace`; on construction it creates a git worktree under `<DSF_HOME>/.worktrees/<feature>/<NN>/` from the configured base branch, and `applyPatch` / `createCommit` are scoped to that worktree
- [ ] The dispatch primitive reads `dsf.config.json` `workspace.kind` and instantiates `LocalWorkspace` (default) or `WorktreeWorkspace` per ticket
- [ ] The `createCommit` tool records the resulting SHA as the worktree's branch head and the Engine records it in the audit log via `lib/implement-analysis.ts:isGitSha`
- [ ] `tests/engine/seams/policy-gate.test.ts` exercises the gate: an `npm install` call is denied, an `npm test` call is allowed, a write to `/etc/passwd` is denied, an oversized output is truncated
- [ ] `tests/engine/seams/workspace/worktree.test.ts`: creates a `WorktreeWorkspace`, applies a patch, commits, asserts the commit exists only on the worktree's branch (not on the base branch)
- [ ] Every existing role-migration test (04–10) is re-run with `WorktreeWorkspace` and the policy gate enabled; all must still pass
- [ ] The replay harness still passes
- [ ] `npm run typecheck` passes
- [ ] `npm test` passes

## Audit
