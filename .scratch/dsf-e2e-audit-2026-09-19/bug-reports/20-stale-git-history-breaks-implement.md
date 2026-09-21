# Bug report: stale git history across E2E runs derails implement

## Summary

Run12's implement committed `34ad442` ("feat: bootstrap Express skeleton
with /healthz (ticket 01)") into the sandbox repo. The E2E driver's Phase A
cleanup only removes `.scratch` and `docs/agents` — it never touches `.git` —
so run13's implement worker for the same ticket 01 found the work already
committed. `git status` read "nothing to commit" and the worker emitted a
commit record re-using the stale sha (identity == run12's artifact,
`commit-34ad442eed538fb8d90feeff210a0210340f19dd`) **without an
`implement_analysis`**, so the engine refused with

```
DISPATCH_REJECTED — transition T11 requires a populated
agent_result.implement_analysis
```

Observed 2026-09-21 E2E run13 Phase D ticket 01 (`033-dispatch.stderr`).
This unmasked only now because ticket 18/19 made the first-ever *parseable*
implement reach the T11 decision.

## Expected behavior

Each E2E run starts from a pristine repo: no leftover commits from a previous
run, so an implement worker has a real diff to commit and emits a real
ImplementAnalysis.

## Root cause

Driver hygiene gap: `rm -rf "$REPO/.scratch" "$REPO/docs/agents"` resets
tracker state but not git state. Unlike `.scratch`, `.git` is durable across
runs.

## Fix

The E2E driver (sandbox harness, `/tmp/capstone-todo/e2e/dsf-e2e.sh`) now
wipes git and re-initializes an empty slate repo at Phase A:

```
rm -rf "$REPO/.git"
git -C "$REPO" init -q
git -C "$REPO" config user.email e2e@dsf.local
git -C "$REPO" config user.name  dsf-e2e
git -C "$REPO" commit --allow-empty -q -m "empty slate"
```

The cached `34ad442` is gone before run14; the empty initial commit keeps a
valid `master` ref for the merge verb's expected states.