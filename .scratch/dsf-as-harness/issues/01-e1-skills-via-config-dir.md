# 01: E1 — `OPENCODE_CONFIG_DIR` skill discovery probe

`OPENCODE_CONFIG_DIR=<path>` tells opencode to load agents, commands, and skills from a custom `.opencode`-shaped directory layered over the user's normal global config. ADR-0009 acceptance condition E1 verifies the opencode skill tool actually lists DSF runtime skills sourced from the harness's `<DSF_HOME>/.opencode/skills/` when the env var is set. If the probe fails, the design pivots to a fallback where the dispatch primitive inlines each `SKILL.md` into the rendered role prompt's `promptArgs` block at dispatch time. ADR-0009's Consequences section records E1 as a locked-in design condition.

**What to build:** A bootstrap test under `tests/harness-bootstrap/` that, given a fresh harness install, spawns `opencode run --agent dsf-triage --dir=<empty-tmp> --prompt "list available skills"`, captures stdout, and asserts the six DSF runtime skill names appear in the worker's available-skills surface. On failure, the test prints an explicit fallback-toggle message so the design switches to inline-skill rendering without ambiguity.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The probe runs against an empty target repo (no `.opencode/` in the target).
- [ ] The probe sets `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode` on the spawned opencode process.
- [ ] Asserts the worker's response enumerates the six DSF runtime skills (`triage`, `refine`, `implement`, `review`, `verify`, `merge`).
- [ ] On failure, prints "E1: skill discovery via OPENCODE_CONFIG_DIR did not return the DSF runtime skills; the design falls back to inlined SKILL.md bodies in promptArgs" with the dispatch primitive change required.
- [ ] The test runs as part of `npm test` and does not require a real LLM in CI (canned opencode output or a stubbed dispatcher).

## Audit
