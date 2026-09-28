# 08: Router: `--repo` flag + git-toplevel defaulting

Every verb in the engine reads and writes files relative to its target. Today the router has a `--cwd` flag with similar semantics; for the harness flow the verb-level flag is renamed/repurposed to `--repo` so the UX matches the "DSF drives a target repo" framing. When omitted, the verb resolves to the git-toplevel of `process.cwd()`. When `process.cwd()` is not in a git worktree, the verb refuses with `not_in_git_repo` and exits non-zero.

**What to build:** Every verb reads `--repo=<path>` from the flag set; missing flag → `process.cwd()` → `git-toplevel` resolver; non-git cwd refuses with `not_in_git_repo`. Subdirectory-of-monorepo invocation resolves to the worktree toplevel so `.scratch/` lives at the toplevel. The router signature and registry shape are unchanged.

**Blocked by:** None (orthogonal to dispatch)

**Status:** ready-for-agent

- [ ] Every verb (read-only, write, plus the new scaffold / tui / run verbs in T10–T12) accepts `--repo=<path>`.
- [ ] When `--repo` is omitted, the verb's effective cwd is `git rev-parse --show-toplevel` on `process.cwd()`.
- [ ] When that resolver returns null, the verb refuses with `not_in_git_repo` (structured refusal code, non-zero exit).
- [ ] Subdirectory invocation within a git worktree resolves to the worktree toplevel (not the package dir).
- [ ] Router-level test asserts the defaulting rule and the `not_in_git_repo` refusal at the `route()` entry point.

## Audit
