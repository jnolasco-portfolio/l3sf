# 03: Increase opencode worker idle timeout for slow LLM models

The dispatch primitive's 10-minute idle timeout (`DEFAULT_IDLE_TIMEOUT_MS = 600_000` in `lib/engine/spawn.ts:19`) is too short for the `openrouter/openrouter/free` model. During the 2026-09-19 E2E re-run, the first intake timed out after 13+ minutes.

**Found during E2E on 2026-09-19** (`/tmp/capstone-todo/e2e/dsf-e2e.sh` Phase B, first intake). Bug report at `.scratch/dsf-e2e-audit-2026-09-19/bug-reports/03-worker-idle-timeout-too-short.md` has the full reproducer.

**What to build:**

1. Increase `DEFAULT_IDLE_TIMEOUT_MS` from `600_000` (10 min) to `1800_000` (30 min) in `lib/engine/spawn.ts:19`.
2. Add an `--idle-timeout=<ms>` flag to the `intake` and `dispatch` verbs so callers can tune per-call without recompiling.
3. Add a regression test that asserts the flag is wired through to `spawn.run()`.
4. Update the E2E driver to pass `--idle-timeout=1800000` so the run is reproducible against the free model.

**Blocked by:** None.

**Status:** ready-for-agent

- [ ] `DEFAULT_IDLE_TIMEOUT_MS` increased to `1800_000` (30 min).
- [ ] `intake` and `dispatch` verbs accept `--idle-timeout=<ms>` and pass it through to `spawn.run()`.
- [ ] Regression test asserts the flag wiring.
- [ ] E2E driver updated to pass `--idle-timeout=1800000`.
- [ ] Bug report referenced from PR description.
