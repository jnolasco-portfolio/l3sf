# 20: E2E driver must blank-slate the sandbox git repo between runs

Leftover commits from a previous run break implement: the worker finds the
ticket's work already committed, produces an empty commit record (re-using the
stale sha) and no `implement_analysis`, and the engine refuses T11 with
`DISPATCH_REJECTED — transition T11 requires a populated
agent_result.implement_analysis`.

**Found during E2E 2026-09-21 (run13).** Bug report:
`.scratch/dsf-e2e-audit-2026-09-19/bug-reports/20-stale-git-history-breaks-implement.md`.

**What to change:** the sandbox E2E driver (`/tmp/capstone-todo/e2e/dsf-e2e.sh`
Phase A cleanup) must also wipe `.git` and re-init an empty slate repo so each
run is hermetic — tracker state *and* version-control state start fresh.
Replacing only `.scratch`+`docs/agents` left version-control state durable
across runs, which ticket 18/19's first reachable implement surfaced.

**Blocked by:** None.

**Status:** done

- [x] Driver re-inits git at Phase A (drop `.git`, re-init, empty initial commit).
- [x] Maintenance note: keep the DSF engine code untouched for this ticket —
  it is harness hygiene, not engine behavior.