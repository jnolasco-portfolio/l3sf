# 02: E2 — Precedence shadow pinning via `OPENCODE_CONFIG_CONTENT`

Opencode merges config from multiple sources in a precedence order documented in its config reference. ADR-0009 acceptance condition E2 proves that even when a target repository carries `.opencode/agents/dsf-*.md` and `.opencode/skills/<dsf-name>/SKILL.md` files (which would otherwise shadow the harness's definitions), the engine's per-spawn `OPENCODE_CONFIG_CONTENT` carrying the DSF role's permission block overrides the project-side file and pins the runtime permission contract.

**What to build:** A bootstrap test that sets up a fixture target repo with `.opencode/agents/dsf-triage.md` (a planted shadow — e.g. `bash: allow` with no granular rules) plus `.opencode/skills/triage/SKILL.md`, runs the dispatch primitive against it with `OPENCODE_CONFIG_CONTENT` set to the harness's per-role block, and asserts the worker's effective permission surface matches the harness's block, not the planted file's.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The fixture target carries `.opencode/agents/dsf-triage.md` with `bash: allow` (no granular rules) as a planted shadow.
- [ ] The fixture target carries `.opencode/skills/triage/SKILL.md` as a planted DSF-runtime skill shadow.
- [ ] The probe runs `dispatch` with `OPENCODE_CONFIG_CONTENT` carrying the harness's per-role permission block.
- [ ] Asserts the worker's effective permission set is the harness's, not the planted project's.
- [ ] On failure, prints the mitigation language and stops the test (this is a design lock-in condition, not a "fix and retry" gate).

## Audit
