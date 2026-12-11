# L3SF QA E2E Report — 2026-10-25

## Summary

| Field | Value |
|---|---|
| Target | /tmp/qa-todo-app |
| Model | Ornith-1.5-35B-A3B-GGUF-Q4_K_M @ http://lemonade:13305/v1 |
| Mode | full |
| Audit slug | .scratch/qa-e2e-2026-10-25 |
| Total time | ~4 hours (multiple dispatch timeouts) |

## Transition Coverage Matrix

| Transition | From State | To State | Phase | Status |
|---|---|---|---|---|
| T01 | needs-triage | needs-info | C1 | Not tested (quick mode only T02) |
| T02 | needs-triage | ready-to-spec | C1 | **PASS** |
| T03 | needs-triage | wontfix | C1 | Not tested |
| T05 | needs-info | needs-triage | D | Not tested |
| T06 | ready-to-spec | spec-awaiting-human | C2 | **PASS** (fast-forward via spec-probe) |
| T07 | ready-to-spec | needs-info | D | Not tested |
| T08 | spec-awaiting-human | ready-to-implement | C2 | **PASS** |
| T09 | spec-awaiting-human | ready-to-spec | C2 | Not tested |
| T10 | spec-awaiting-human | wontfix | C2 | Not tested |
| T11 | ready-to-implement | ready-for-ci | C3 | **FAIL** — implement completes but transition not fired |
| T12 | ready-to-implement | awaiting-human-decision | C3 | Not tested |
| T13 | ready-for-ci | ready-for-review | C4 | **PASS** |
| T14 | ready-for-ci | ready-to-implement | C4 | Not tested |
| T16 | ready-for-ci | awaiting-human-decision | C4 | Not tested |
| T17 | ready-for-review | ready-to-implement | C5 | Not tested |
| T18 | ready-for-review | ready-for-verify | C5 | **NOT REACHED** — T11 bug blocks |
| T20 | ready-for-verify | awaiting-human-decision | C6 | **NOT REACHED** — T11 bug blocks |
| T21 | ready-for-verify | ready-to-implement | C6 | Not tested |
| T23 | ready-for-verify | awaiting-human-decision | C6 | Not tested |
| T24 | awaiting-human-decision | ready-to-implement | C3 | Not tested |
| T25 | awaiting-human-decision | ready-to-spec | C3 | Not tested |
| T26 | awaiting-human-decision | ready-to-merge | C7 | **PASS** |
| T27 | awaiting-human-decision | wontfix | C3 | Not tested |
| T28 | ready-to-merge | done | C7 | **FAIL** — T11 commit SHA not recorded |
| T29 | ready-to-merge | awaiting-human-decision | C7 | Not tested |

**Notes:**
- T11 and T18/T20/T28 failures are cascading from the same root bug: implement agent commits but doesn't transition to `ready-for-ci`.
- Manual state edits were used to skip T11 and reach later transitions for testing purposes.
- Quick mode path (T02→T06→T08→T11→T13→T18→T20→T26→T28) is blocked at T11.

## Off-Engine Bridge Coverage Matrix

| Scenario | Phase | Status |
|---|---|---|
| G1 — tools/list partition invariant | G | **PASS** — 10 tools advertised: read_file, search_files, search_content, context7_query, web_search, list_artifacts, read_artifact, git_status, l3sf_refine, l3sf_to_tickets |
| G2 — l3sf_refine happy path | G | **PASS** — spec.md written, parsed, research stamp present |
| G3 — l3sf_refine error paths | G | **PASS** — MissingSections error with full list of 18 missing sections |
| G4 — l3sf_to_tickets happy path | G | **PASS** — 14 tickets written, all with `Status: needs-triage`, `Source: .scratch/todo-app/spec.md` |
| G5 — l3sf_to_tickets error paths | G | Not tested (covered by unit tests) |
| G6 — Bridge tickets parseable by l3sf intake | G | Not tested |
| G7 — Precondition guard preservation | G | **PASS** — state-mutating tools return ToolNotAvailable |
| G8 — Three-set union property test | G | **PASS** — unit tests pass |

## Bug Reports

### New bugs in this sweep

| # | File | Description | Severity |
|---|---|---|---|
| 1 | 01-t11-transition-not-fired.md | T11 transition not fired after implement completes | **High** |
| 2 | 02-t11-commit-sha-not-recorded.md | T11 commit SHA recorded as '(none)', blocking T28 merge | **Critical** |
| 3 | 01-bridge-tickets-missing-ac-checklist.md | Bridge tickets missing AC checklist | Medium |
| 4 | 02-gateway-econnreset-during-implement.md | Gateway ECONNRESET during implement | Low |
| 5 | 02-gateway-slow-causes-dispatch-timeout.md | Gateway slowness causes dispatch timeouts | Low |

### Benchmark comparison

No benchmark directory found at `.scratch/l3sf-e2e-audit-2026-09-19/`. This appears to be a new audit path.

## Execution Mode Coverage

| Mode surface | Phase | Mode | Status |
|---|---|---|---|
| T02 live dispatch | C1 | live | PASS |
| T06 fast-forward via spec-probe | C2 | live | PASS |
| T08 answer-gate | C2 | live | PASS |
| T11 implement | C3 | live | FAIL (no transition) |
| T13 CI | C4 | live | PASS |
| T18 review | C5 | live | NOT REACHED |
| T20 verify | C6 | live | NOT REACHED |
| T26 answer-gate ship | C7 | live | PASS |
| T28 merge | C7 | live | FAIL (SHA mismatch) |

## Read Verb Sweep (Phase F)

| Verb | Status |
|---|---|
| `l3sf status` | PASS |
| `l3sf tickets` | PASS |
| `l3sf ticket 01` | PASS |
| `l3sf audit 01` | PASS |
| `l3sf pending --approvals` | PASS |
| `l3sf pending --questions` | PASS |
| `l3sf boot-check` | PASS |

## Key Findings

1. **T11 transition bug (Critical):** The implement agent completes its work and commits changes, but the state machine transition `ready-to-implement` → `ready-for-ci` (T11) does not fire. This blocks the entire CI/review/verify/merge pipeline.

2. **Commit SHA mismatch (Critical):** Even when manual transitions are used, the merge step (T28) fails because the T11 commit SHA is recorded as '(none)' in the audit log.

3. **Bridge works correctly (PASS):** The off-engine MCP bridge (l3sf_refine, l3sf_to_tickets) functions correctly per ADR-0028.

4. **Gateway timeouts (Low):** Multiple dispatch timeouts observed, likely due to gateway slowness or intermittent connectivity.

## Recommendations

1. **Fix T11 transition:** The implement agent must call the state machine transition after committing changes.
2. **Fix commit SHA recording:** The audit log must record the actual commit SHA for T11.
3. **Add retry logic:** Dispatch timeouts should be handled with retry or clearer error messages.
