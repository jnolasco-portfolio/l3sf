# 10: `dsf scaffold --repo=<path>` verb

`dsf scaffold` writes the per-target matt-pocock compatibility surface: an `## Agent skills` block in `AGENTS.md` (or `CLAUDE.md` if that already exists) and the four `docs/agents/{issue-tracker,triage-labels,domain}.md` files. It does NOT copy DSF's agents, skills, `bin/`, `lib/`, or modify `package.json`. It runs idempotently and refuses with `shadowed_by_project_opencode` if the target already carries files at `.opencode/agents/dsf-*.md` or matching DSF-runtime skill folders, since those would shadow the harness's agents and skills.

**What to build:** From any directory, `dsf scaffold --repo=<path>` writes the four scaffold files into the target repo, idempotently. Re-running detects files already present and skips them, printing `wrote: <path>` / `skipped: <path>` per file. A pre-write probe detects shadowing collisions and refuses with a typed refusal. First-time scaffold of a target repo yields four files in one command.

**Blocked by:** 08 (verb inherits `--repo` plumbing)

**Status:** ready-for-agent

- [ ] `dsf scaffold --repo=<path>` writes (or refreshes) `AGENTS.md` with the `## Agent skills` block per the DSF fork of `setup-matt-pocock-skills` rules; if `CLAUDE.md` exists, edits `CLAUDE.md` and never creates `AGENTS.md`.
- [ ] `dsf scaffold` writes `docs/agents/issue-tracker.md` (Local Markdown by default), `docs/agents/triage-labels.md`, and `docs/agents/domain.md`.
- [ ] Re-running `dsf scaffold` against a target that already carries those files prints `skipped: <path>` for each, leaving content untouched.
- [ ] `dsf scaffold` against a target that carries `.opencode/agents/dsf-*.md` or `.opencode/skills/{triage,refine,implement,review,verify,merge}/` refuses with `shadowed_by_project_opencode`.
- [ ] `dsf scaffold` does NOT write `.opencode/agents/*`, `.opencode/skills/*`, `bin/`, `lib/`, or any `package.json` field.
- [ ] Tests at the CLI seam cover fresh, idempotent, and shadow-refused paths.

## Audit
