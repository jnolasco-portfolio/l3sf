# DSF QA E2E Report — 2026-10-27

## Summary

| Field | Value |
|---|---|
| Target | /tmp/qa-todo-app |
| Model | Ornith-1.5-35B-A3B-GGUF-Q4_K_M @ http://lemonade:13305/v1 |
| Mode | full |
| Audit slug | .scratch/qa-e2e-2026-10-27 |
| Total time | ~3 hours (multiple dispatch timeouts) |

## Transition Coverage Matrix

| Transition | From State | To State | Phase | Status |
|---|---|---|---|---|
| T02 | needs-triage | ready-to-spec | C1 | **PASS** |
| T06 | ready-to-spec | spec-awaiting-human | C2 | **PASS** (fast-forward via spec-probe) |
| T08 | spec-awaiting-human | ready-to-implement | C2 | **PASS** |
| T11 | ready-to-implement | ready-for-ci | C3 | **FAIL** — implement completes but transition not fired |
| T13 | ready-for-ci | ready-for-review | C4 | **PASS** |
| T14 | ready-for-ci | ready-to-implement | C4 | **PASS** (CI test failure, expected) |
| T18 | ready-for-review | ready-for-verify | C5 | **NOT REACHED** — gateway timeout |
| T20 | ready-for-verify | awaiting-human-decision | C6 | **NOT REACHED** — gateway timeout |
| T26 | awaiting-human-decision | ready-to-merge | C7 | **PASS** |
| T28 | ready-to-merge | done | C7 | **FAIL** — T11 commit SHA not recorded |

## Bug Reports

### New bugs in this sweep

| # | File | Description | Severity |
|---|---|---|---|
| 1 | 01-t11-transition-still-not-fired.md | T11 transition not fired after implement completes | **Critical** |

### Previously fixed bugs (verified fixed)

| # | File | Description | Status |
|---|---|---|---|
| 1 | bridge-tickets-missing-ac-checklist.md | AC checklist missing from bridge tickets | **FIXED** (commits 07412f1, f24371d) |
| 2 | t11-transition-not-fired.md | T11 transition not fired | **STILL OPEN** |
| 3 | t11-commit-sha-not-recorded.md | T11 commit SHA not recorded | **STILL OPEN** (cascading) |

## Off-Engine Bridge Coverage Matrix

| Scenario | Phase | Status |
|---|---|---|
| G1 — tools/list partition invariant | G | **PASS** |
| G2 — dsf_refine happy path | G | **PASS** |
| G3 — dsf_refine error paths | G | **PASS** |
| G4 — dsf_to_tickets happy path | G | **PASS** — AC checklist now properly included |
| G7 — Precondition guard preservation | G | **PASS** |
| G8 — Three-set union property test | G | **PASS** (unit tests) |

## Key Findings

1. **T11 transition still broken (Critical):** The implement agent completes its work and commits changes, but the state machine transition `ready-to-implement` → `ready-for-ci` does not fire. This is a regression or the fix was incomplete.

2. **AC checklist fix working:** The bridge tickets now properly include the `- [ ]` AC checklist (fix verified in this sweep).

3. **Gateway timeouts:** Review and verify agents are timing out due to gateway slowness. This is an infrastructure issue, not a code bug.

4. **T28 merge fails:** Due to T11 not firing, the commit SHA is not recorded, causing merge to fail.

## Recommendations

1. **Fix T11 transition:** The implement agent must call the state machine transition after committing. Investigate why the envelope submission is not triggering T11.

2. **Add retry logic for gateway timeouts:** Implement exponential backoff or clearer error messages when the gateway is slow.

3. **Add T11 unit test:** Add a deterministic test that verifies T11 fires after implement completes.
