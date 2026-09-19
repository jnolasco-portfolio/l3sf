# Bug report — opencode provider passes `--prompt` but opencode 1.18.31 rejects it; workers never receive the rendered prompt

**Found at:** Phase B of E2E (`/tmp/capstone-todo/e2e/dsf-e2e.sh`) — first `dsf intake --feature=todo-app --identity=...` invokes `dispatch(triage)` and fails with `ENVELOPE_EXTRACTION_FAILED — no '</agent_result>' tag found on stdout`.

**Symptom:** Every dispatch (Triage, Refine, Implement, Review, Verify, Merge) is supposed to spawn `opencode run --agent dsf-<role> --prompt <rendered> --auto`. The `--prompt <value>` flag is rejected by opencode 1.18.31: it is not a recognized option. The worker still runs, but it runs against the opencode "build" default agent and with **no prompt at all** — so the worker has no idea which role it is and what the ticket body says. The worker writes files / runs commands / tries to implement the request as if it were a general-purpose Implement agent.

**Expected:** opencode runs the dispatched role, the rendered role prompt + ticket context + envelope instruction are delivered to the model, and the model emits an `<agent_result>...</agent_result>` block on stdout.

**Observed:** Two failure modes coexist:

1. `agent "dsf-triage" not found. Falling back to default agent` (stderr). Opencode lists its agents when `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode` is set, but `dsf-<role>` is not among them — the harness's per-role agent files live at `<DSF_HOME>/agents/dsf-<role>.md`, not at `<DSF_HOME>/.opencode/agents/`. The dispatch primitive does pass the role prompt content via the prompt text, but `--agent` itself falls back.
2. `--prompt` is silently ignored. `opencode run --help` shows the prompt must be a positional `[message..]` argument, not `--prompt <value>`. With `--prompt` ignored, the worker runs with an empty message and emits nothing useful.

The combination: the worker (running as the default "build" agent, with an empty prompt, with no role-specific tool allowlist) acts as a general implementer. It reads the current working directory's ticket file, decides "this is a todo app spec, let me build it", writes source files, runs `npm test`, edits them — exactly what an Implement worker would do. It never emits an envelope, because it has no idea envelopes are expected.

**Reproducer:**

```sh
DSF=/home/jnolasco/code/jnolasco/dark-factory
mkdir -p /tmp/dsf-bug-repro && cd /tmp/dsf-bug-repro
git init -q && git commit -q --allow-empty -m init
echo '{"model":"openrouter/openrouter/free"}' > opencode.json
git add opencode.json && git commit -q -m init
$DSF/node_modules/.bin/tsx $DSF/bin/dsf.ts tui --scaffold --repo=$PWD  # scaffold writes tracker config
mkdir -p .scratch/todo-app/issues
echo 'Status: needs-triage' > .scratch/todo-app/issues/01-test.md
echo '' >> .scratch/todo-app/issues/01-test.md
echo '# Test' >> .scratch/todo-app/issues/01-test.md
echo '' >> .scratch/todo-app/issues/01-test.md
echo '## Audit' >> .scratch/todo-app/issues/01-test.md
$DSF/node_modules/.bin/tsx $DSF/bin/dsf.ts dispatch 01 --feature=todo-app --repo=$PWD
# stdout: <no envelope extracted>  (the worker ran but emitted no <agent_result>)
# stderr: {"kind":"refused","refusalCode":"DISPATCH_REJECTED","message":"dispatch failed: ENVELOPE_EXTRACTION_FAILED — dispatch(triage): ENVELOPE_EXTRACTION_FAILED — no '</agent_result>' tag found on stdout; expected a single <agent_result>...</agent_result> JSON block"}
# exit:   1
```

**Reproduction environment:**

- DSF source: this repo, working tree at `2fff4ac + follow-on commits`.
- opencode: 1.18.31 (on PATH; `which opencode` → `/home/jnolasco/.opencode/bin/opencode`).
- Node: v24.21.0.
- OS: linux x86_64.

**Source location:**

- `lib/engine/providers/opencode.ts:112-124` — `spawn()` builds the argv as `[RUN_SUBCOMMAND, AGENT_FLAG, "dsf-<role>", PROMPT_FLAG, <prompt>]`. `PROMPT_FLAG = "--prompt"` (line 25).
- The flag is also referenced in `tests/engine/providers/opencode.test.ts` (mocked, so the bug never surfaces in CI).

**Companion bug:** Even with `--prompt` fixed, `--agent dsf-<role>` falls back to "build" because the harness's role files live at `<DSF_HOME>/agents/` (not `.opencode/agents/`). Two possible fixes:

1. **Symlink / copy:** Make `<DSF_HOME>/.opencode/agents/dsf-<role>.md` point at `<DSF_HOME>/agents/dsf-<role>.md` (the canonical files). The dispatch primitive's `readRolePrompt` already searches both paths, but opencode itself only reads from the `OPENCODE_CONFIG_DIR` tree.
2. **Provider fix:** `opencodeProvider.spawn()` should pass the prompt as a positional argument, not `--prompt`. Confirm against the installed opencode version.

**Suggested fix order:**

1. `lib/engine/providers/opencode.ts:25, 116-122` — replace `--prompt` with the positional-argument form. Verify against `opencode run --help` on the installed binary.
2. Either symlink `<DSF_HOME>/.opencode/agents/dsf-<role>.md → <DSF_HOME>/agents/dsf-<role>.md`, or move the canonical files into `.opencode/agents/`.
3. Re-run the E2E; the harness happy path should land at `done`.
