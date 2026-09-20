# 04: Fix OpenCode provider prompt argument & agent discovery

**What to build:** The OpenCode provider will correctly pass prompts as positional arguments to workers and successfully discover `dsf-<role>` agents via symbolic links, ensuring workers receive full context and execute their intended roles.

**Blocked by:** None (can start immediately)

Status: done

- [x] Provider passes prompt as positional argument (not `--prompt` flag)
- [x] Symlinks created: `<DSF_HOME>/.opencode/agents/dsf-<role>.md → <DSF_HOME>/agents/dsf-<role>.md`
- [x] Agent discovery works with `OPENCODE_CONFIG_DIR`
- [x] Regression tests for provider argv shape
- [x] E2E driver confirms fix against real opencode

**Commit:** `a2f58de` fix(provider+agents): opencode 1.18.31 compat

## Audit
