# 06: Dispatch primitive: `--auto` + per-spawn env vars

The dispatch primitive currently spawns `opencode run --agent dsf-<role> --prompt <rendered>` and threads env vars through the spawn. For the harness flow, each spawn must also include `--auto`, `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode` (so workers see DSF agents and skills), `OPENCODE_PERMISSION` (an inline override flipping `external_directory` and `doom_loop` from `ask` to `allow`), and `OPENCODE_CONFIG_CONTENT` (carrying the dispatched role's per-role permission block so the harness's contract wins over any project-side `.opencode/agents/dsf-*.md`).

**What to build:** A worker invocation through `dsf dispatch --repo=<tmp>` (or via the dispatch primitive directly) sets the four flag/env combinations and proceeds non-interactively against the target, with the per-role permission block honoured and the harness-side agents / skills discoverable to the worker. The dispatch primitive's error surface is unchanged (`OPENCODE_BIN_NOT_FOUND`, `SPAWN_FAILED`, `TIMEOUT`, `ENVELOPE_EXTRACTION_FAILED`, `ENVELOPE_VALIDATION_FAILED`).

**Blocked by:** 01 (E1), 02 (E2), 04 (E4), 05 (audit)

**Status:** ready-for-agent

- [ ] The spawn args list includes `--auto` for every role invocation.
- [ ] The spawn env sets `OPENCODE_CONFIG_DIR` to `<DSF_HOME>/.opencode`.
- [ ] The spawn env sets `OPENCODE_PERMISSION` (inline JSON) flipping `external_directory` and `doom_loop` to `allow`.
- [ ] The spawn env sets `OPENCODE_CONFIG_CONTENT` (inline JSON) carrying the dispatched role's permission block.
- [ ] A worker run from a target with `.opencode/agents/dsf-*.md` planted still sees the harness's permission contract (E2 re-confirmed at the dispatch primitive seam).
- [ ] A worker run with the harness's `<DSF_HOME>/.opencode/skills/` present lists the DSF runtime skills (E1 re-confirmed at the dispatch primitive seam).
- [ ] A worker run against an empty target writes no cwd-relative state (E4 re-confirmed at the dispatch primitive seam).
- [ ] Existing `DispatchError` codes and shapes are unchanged; the dispatch primitive's existing tests still pass.
- [ ] A per-spawn audit log line shows the four flag/env values for human inspection.

## Audit
