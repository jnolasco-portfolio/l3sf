# Bug report — `dsf boot-check` writes refusal JSON to stdout, not stderr

**Found at:** Phase A of E2E (`/tmp/capstone-todo/e2e/dsf-e2e.sh`) — `dsf boot-check --repo=/tmp/capstone-todo` against an unscaffolded target.

**Symptom:** Every other `dsf` verb (`dispatch`, `intake`, `answer-gate`, `run`, etc.) writes its refusal JSON to **stderr** via the shared `writeRefusal` helper. `boot-check` writes the JSON refusal to **stdout** and a human-readable summary to **stderr**. This breaks the canonical contract every other consumer in the codebase relies on (`tests/smoke/full-workflow-smoke.test.ts:139` does `JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}")`).

**Expected:** Refusal JSON on stderr, exit 1, exit code 1. Either nothing on stdout, or only the success-path `{"kind":"ready"}` JSON.

**Observed:** Refusal JSON on stdout (`{"kind":"refused","refusalCode":"tracker_unconfigured","message":"..."}`). A human-readable line on stderr (`DSF boot refused (tracker_unconfigured): ...`). Exit code 1.

**Reproducer:**

```sh
mkdir /tmp/dsf-bug-repro && cd /tmp/dsf-bug-repro && git init -q && git commit -q --allow-empty -m init
DSF=/home/jnolasco/code/jnolasco/dark-factory
$DSF/node_modules/.bin/tsx $DSF/bin/dsf.ts boot-check --repo=$PWD
# stdout: {"kind":"refused","refusalCode":"tracker_unconfigured","message":"Refusing to boot: ..."}
# stderr: DSF boot refused (tracker_unconfigured): Refusing to boot: ...
# exit:   1
```

**Reproduction environment:**

- DSF source: this repo, working tree at `2fff4ac feat(harness): single-install harness + per-target scaffold (ADR-0009) + 3 follow-on commits`.
- Node: v24.21.0.
- opencode: 1.18.31 (on PATH).
- OS: linux x86_64.

**Source location:** `lib/engine/verbs/boot-check.ts:41-46` — the verb writes JSON to `args.stdout` (line 41), then writes the human-readable summary to `args.stderr` (line 43-45). Every other verb uses `writeRefusal(args.stderr, ...)` (see `lib/engine/ticket-index.ts:142-147`).

**Suggested fix:** Replace the verb body so the refusal path uses `writeRefusal(args.stderr, ...)` and emits nothing to stdout; the success path emits `{"kind":"ready"}` to stdout (the only consumer of success-path JSON is `tests/boot-check-cli.test.ts`, which reads stdout — leave that alone).
