# Bug report: opencode worker idle timeout too short for openrouter/free model

## Summary

The dispatch primitive's 10-minute idle timeout (`DEFAULT_IDLE_TIMEOUT_MS = 600_000` in `lib/engine/spawn.ts`) is too short for the `openrouter/openrouter/free` model used in the E2E validation. During the 2026-09-19 E2E re-run, the first intake (ticket 01) timed out after 13+ minutes with no stdout produced.

## Steps to reproduce

1. Start with a fresh Target repo: `rm -rf /tmp/capstone-todo && mkdir /tmp/capstone-todo && cd /tmp/capstone-todo && git init && git add . && git commit -m "initial"`
2. Run `bash /tmp/capstone-todo/e2e/dsf-e2e.sh` with `OPENROUTER_API_KEY` set
3. Phase B intake of ticket 01 hangs for 13+ minutes
4. Fails with: `dispatch failed: TIMEOUT — dispatch(triage): TIMEOUT — worker produced no stdout for the configured ms; killed via SIGTERM/SIGKILL`

## Expected behavior

Intake should complete within the idle timeout. The free model can take 10-15 minutes for complex prompts.

## Observed behavior

```
[02:22:21Z] Intaking 01-project-bootstrap
[02:35:37Z] DEFECT [B intake] expected exit 0, got 1 — intake of 01-project-bootstrap
```

Stderr:
```json
{"kind":"refused","refusalCode":"INTAKE_DISPATCH_REFUSED","message":"dispatch failed: TIMEOUT — dispatch(triage): TIMEOUT — worker produced no stdout for the configured ms; killed via SIGTERM/SIGKILL"}
```

## Root cause

`DEFAULT_IDLE_TIMEOUT_MS = 600_000` (10 min) in `lib/engine/spawn.ts:19`. The `openrouter/openrouter/free` model can take 13+ minutes for the role prompt + triage analysis. The worker is killed before it can produce the `<agent_result>` envelope.

## Suggested fix

1. Increase the default idle timeout to at least 1200_000 (20 min) or 1800_000 (30 min)
2. Or add an `--idle-timeout` flag to `dsf intake` / `dsf dispatch` so callers can tune per-call
3. Or add adaptive timeout based on prompt length

## Source location

- `lib/engine/spawn.ts:19` — `export const DEFAULT_IDLE_TIMEOUT_MS = 600_000;`
- `lib/engine/spawn.ts:55` — `idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,`
- `lib/engine/dispatch.ts` — passes `idleTimeoutMs` to `spawn.run()`
