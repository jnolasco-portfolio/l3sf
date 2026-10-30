# 08: restrict the run_tests tool to test-runner commands — it executes arbitrary caller-supplied commands verbatim

**What to build:** the wired `run_tests` execute in `lib/engine/seams/tools.ts` (line ~333) runs the caller-supplied `command` string verbatim through `ws.run(splitCommand(command)[0], …)` — arbitrary process spawn from a tool whose contract is "Run the repository's test command". During the 2026-10-17 sweep the implement sub-agent passed `git reset --mixed <sha>` through `run_tests` and rewound the target repo's branch backward past two commits (reflog: `reset: moving to <sha>`). The tool's allowlist `argv[0]` to test-runner executables (`node`, `npm`, `npx`, `pnpm`, `yarn`, `vitest`, `tsc`) and refuse anything else — especially `git` — with a typed result naming the allowed prefixes, so the model records a `known_limitations` row instead of mutating git history through a test tool. The probed default (`npm test` when `command` is absent) is unaffected. See `.scratch/qa-e2e-2026-10-16-full-rerun/bug-reports/08-implement-reset-rewinds-branch.md`.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] `run_tests` with `command: "git reset --mixed HEAD~1"` refuses with a typed error / non-zero RunResult and does not execute; the reflog is untouched.
- [x] `run_tests` with no argument still probes `package.json scripts.test` and runs `npm test` unchanged.
- [x] A caller-supplied command whose first token is in the runner allowlist (`node`/`npm`/`npx`/`pnpm`/`yarn`/`vitest`/`tsc`) still executes.
- [x] A regression test in `tests/engine/seams/tools.test.ts` (or the owning file) drives the refusal through the wired tool with a fake workspace runner, asserting zero invocations for the refused command.

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
