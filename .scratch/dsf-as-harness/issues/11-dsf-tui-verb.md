# 11: `dsf tui` verb

`dsf tui` wraps opencode (the interactive TUI) in the target's git-toplevel with the harness env exported, so engineers grill, ask, and correct inside the target without leaving it, while seeing DSF's agents and skill prompts (loaded via `OPENCODE_CONFIG_DIR`). `dsf tui` never writes `.scratch/` or the audit log; the canonical state remains engine-only. When `process.cwd()` is not in a git worktree (and `--repo` is omitted), `dsf tui` refuses with `not_in_git_repo` before spawning.

**What to build:** Running `dsf tui` from inside a target (or `dsf tui --repo=<path>` from anywhere) launches opencode's interactive TUI in the target's git-toplevel with `OPENCODE_CONFIG_DIR`, `OPENCODE_PERMISSION`, and `cwd` set to the resolved target. The verb's exit code matches opencode's. An optional `--scaffold` flag chains the scaffold verb before the TUI starts (clean first-time-on-target flow).

**Blocked by:** 06 (uses dispatch's env-pass-through surface), 08 (uses `--repo` plumbing)

**Status:** ready-for-agent

- [ ] `dsf tui` (no args) inside a target launches opencode TUI with `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode` and the worker cwd set to the target's git-toplevel.
- [ ] `dsf tui --repo=<path>` launches the same from any directory.
- [ ] `dsf tui --scaffold` runs `dsf scaffold` first (idempotent), then launches the TUI.
- [ ] `dsf tui` from a non-git cwd refuses with `not_in_git_repo` (no opencode spawn).
- [ ] The verb never reads or writes `.scratch/<feature>/...`; the audit log is untouched.
- [ ] Tests at the CLI seam verify the env vars, the cwd, the `--scaffold` chaining, and the no-git refusal.

## Audit
