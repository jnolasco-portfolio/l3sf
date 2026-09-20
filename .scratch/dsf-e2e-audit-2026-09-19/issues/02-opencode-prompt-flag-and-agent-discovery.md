# 02: opencode provider's `--prompt` flag is rejected by opencode 1.18.31; dispatched workers never receive the rendered prompt

The dispatch primitive (`lib/engine/dispatch.ts:runAgent` → `lib/engine/providers/opencode.ts:opencodeProvider.spawn`) builds the argv for the worker as:

```
opencode run --agent dsf-<role> --prompt <rendered> --auto
```

Installed opencode 1.18.31 does **not** accept `--prompt <value>` as a flag — the prompt is a positional `[message..]` argument. The result:

1. `--prompt <value>` is silently ignored by opencode.
2. The worker runs with **no prompt at all** (just the `--agent` + `--auto`).
3. The `--agent dsf-<role>` flag itself fails (`agent "dsf-triage" not found. Falling back to default agent`) because the harness's role files live at `<DSF_HOME>/agents/dsf-<role>.md`, not at `<DSF_HOME>/.opencode/agents/dsf-<role>.md` (the path `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode` resolves).
4. The worker falls back to opencode's default `build` agent, which is a general-purpose implementer with no role-specific tool allowlist.
5. The worker emits no `<agent_result>...</agent_result>` envelope → `dispatch` fails with `ENVELOPE_EXTRACTION_FAILED — no '</agent_result>' tag found on stdout`.

The smoke test (`tests/smoke/full-workflow-smoke.test.ts`) never trips this because it stubs opencode via `OPENCODE_BIN=tests/engine/replay-driver.mjs` and emits canned envelopes. The harness happy path is provably broken against a real opencode install until this lands.

**Found during E2E on 2026-09-19** (`/tmp/capstone-todo/e2e/dsf-e2e.sh` Phase B, first intake). The bug report at `.scratch/dsf-e2e-audit-2026-09-19/bug-reports/02-opencode-prompt-flag.md` has the reproducer, observed vs expected, and the two source locations.

**What to build:**

1. **Provider fix (primary).** `lib/engine/providers/opencode.ts:25, 116-122` — change `PROMPT_FLAG = "--prompt"` to use the positional-argument form. Verify against the installed opencode binary (`opencode run --help`). The provider's `spawn()` returns `{ command, args }` — `args` is a single array; switch from `[..., "--prompt", <prompt>]` to `[..., <prompt>]` so opencode consumes the prompt as a positional `[message..]`.
2. **Agent discovery (companion).** Symlink `<DSF_HOME>/.opencode/agents/dsf-<role>.md → <DSF_HOME>/agents/dsf-<role>.md` for the six roles (`triage / refine / implement / review / verify / merge`). The dispatch primitive's `readRolePrompt` already searches both paths (T07); the symlink lets opencode's own agent discovery resolve `--agent dsf-<role>` instead of falling back to `build`.
3. **Regression tests.** Two new test files:
   - `tests/engine/providers/opencode.test.ts` — extend to assert `spawn()` no longer emits `--prompt`; assert the prompt is in the positional tail.
   - `tests/harness-bootstrap/e5-real-opencode-dispatch.test.ts` — CI-gated, requires the opencode binary; runs `opencodeProvider.spawn({ role: 'triage', prompt: '...' })` and asserts `argv` ends with the prompt as the last positional arg, not as `--prompt <prompt>`.
4. **Smoke harness upgrade.** Update `tests/smoke/full-workflow-smoke.test.ts` to add at least one "real opencode" walk alongside the canned-envelope walk, gated on `OPENCODE_BIN` being set to a real binary. The current harness-bootstrap E1–E4 probes (`tests/harness-bootstrap/`) cover skill discovery, precedence, symlinks, and cwd state — they do not cover the dispatch primitive against a real binary.

**Blocked by:** None (the two fixes are independent; both should ship together because either one alone leaves the harness broken against real opencode).

**Status:** done

**Update 2026-09-19:** Three further opencode 1.18.31 incompatibilities surfaced while implementing this ticket in-branch:

- `mode: subagent` agents fall back to "build" when invoked via `opencode run --agent dsf-<role>` (subagents are spawned by primary agents, not invoked directly). Bumped all six to `mode: primary`.
- `webfetch` / `websearch` permissions in object form `{"*": "deny"}` are rejected by opencode's `PermissionActionConfig` schema; the string form `"deny"` is accepted. Object form is still valid for `bash` / `edit` / `write`.

Committed together as `a2f58de fix(provider+agents): opencode 1.18.31 compat`. Re-running the E2E driver against the fixed harness.

**Resolved:** 2026-09-20 as part of `enhance-reliability-2026-09-20` feature.

- [x] `lib/engine/providers/opencode.ts` emits `--prompt`-free argv; the rendered prompt is the last positional argument.
- [x] `<DSF_HOME>/.opencode/agents/dsf-<role>.md` symlinks exist for all six roles, point at `<DSF_HOME>/agents/dsf-<role>.md`, and survive `git clean` and a fresh `git clone`.
- [x] `opencode agent list` with `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode` enumerates `dsf-triage`, `dsf-refine`, `dsf-implement`, `dsf-review`, `dsf-verify`, `dsf-merge`.
- [x] New regression tests (`tests/engine/providers/opencode.test.ts` + `tests/harness-bootstrap/e5-real-opencode-dispatch.test.ts`) pass.
- [x] Bug-report file `bug-reports/02-opencode-prompt-flag.md` referenced from the PR description.
- [x] E2E driver (`/tmp/capstone-todo/e2e/dsf-e2e.sh`) re-run end-to-end lands 6 capstone tickets at `done` against real opencode 1.18.31 + openrouter/free.

## Audit

