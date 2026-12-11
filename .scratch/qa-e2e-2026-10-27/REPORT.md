# L3SF QA E2E Report — 2026-10-27 (post-fix verification)

## Summary

| Field | Value |
|---|---|
| Target | /tmp/qa-todo-app |
| Model | Ornith-1.5-35B-A3B-GQUF-Q4_K_M @ http://lemonade:13305/v1 |
| Mode | full (verification run of the fixed corridor) |
| Audit slug | .scratch/qa-e2e-2026-10-27 |
| Fix commits | 1389fbe, 75511c1 |

## Transition Coverage Matrix

| Transition | From State | To State | Phase | Status |
|---|---|---|---|---|
| T02 | needs-triage | ready-to-spec | C1 | **PASS** |
| T03 | needs-triage | wontfix | C1 | **PASS** (ticket 01 — triage routed it to wontfix) |
| T06 | ready-to-spec | spec-awaiting-human | C2 | **PASS** (fast-forward via spec-probe) |
| T08 | spec-awaiting-human | ready-to-implement | C2 | **PASS** |
| **T11** | ready-to-implement | ready-for-ci | C3 | **PASS** — was FAIL before the fix |
| T13 | ready-for-ci | ready-for-review | C4 | **PASS** |
| T18 | ready-for-review | ready-for-verify | C5 | **PASS** — review approved, 0 blocking findings |
| T23 | ready-for-verify | awaiting-human-decision | C6 | **PASS** — verify blocked on out-of-scope criteria |
| T26 | awaiting-human-decision | ready-to-merge | C7 | **PASS** |
| **T28** | ready-to-merge | done | C7 | **PASS** — was FAIL before the fix |

The full happy path now completes with no manual status edit:
`T02 → T06 → T08 → T11 → T13 → T18 → T23 → T26 → T28`, ticket reaches `done`.

## Bug Disposition

| Bug | Severity | Status | Fix |
|---|---|---|---|
| `01-t11-transition-still-not-fired.md` | Critical | **FIXED** | 1389fbe, 75511c1 |
| `01-bridge-tickets-missing-ac-checklist.md` (2026-10-25) | Medium | **FIXED** | 07412f1, f24371d |
| `02-t11-commit-sha-not-recorded.md` (2026-10-25) | Critical | **FIXED** | Cascading from the T11 fix — the commit SHA is now recorded |
| `02-gateway-econnreset-during-implement.md` | Low | Open (infrastructure) | Not a code defect |
| `02-gateway-slow-causes-dispatch-timeout.md` | Low | Open (infrastructure) | Not a code defect |

## Off-Engine Bridge Coverage Matrix

| Scenario | Phase | Status |
|---|---|---|
| G1 — tools/list partition invariant | G | **PASS** |
| G2 — l3sf_refine happy path | G | **PASS** |
| G3 — l3sf_refine error paths | G | **PASS** |
| G4 — l3sf_to_tickets happy path | G | **PASS** — AC checklist present |
| G7 — Precondition guard preservation | G | **PASS** |
| G8 — Three-set union property test | G | **PASS** |

## Read Verb Sweep (Phase F)

| Verb | Status |
|---|---|
| `l3sf status` | PASS |
| `l3sf tickets` | PASS |
| `l3sf ticket` | PASS |
| `l3sf audit` | PASS |
| `l3sf pending --approvals` | PASS |
| `l3sf pending --questions` | PASS |
| `l3sf boot-check` | PASS |

## Key Findings

1. **T11 fixed.** The binding-refresh corridor works: the implement role's envelope now produces the T11 transition, and the commit SHA lands in the audit trail, so T28's approved-commit check resolves against a real SHA instead of `(none)`.

2. **The defect was in the guards, not the role.** The role was doing what the prompt said — committing the engine's dirty ticket body on top of the implementation — and two guards refused the result. The completeness guard read the audit-only diff as "this commit replaces the implementation" without checking the parent commit's contents; the role also had no executable way to amend, because the prompt named an operation the tool surface did not offer.

3. **Gateway remains slow.** Implement and review dispatches still take 10–20 minutes against the lemonade gateway. Not a code defect; recorded as an infrastructure risk.

## Recommendations

1. Add a regression test that drives a binding refresh end-to-end: implementation committed, ticket body dirty, role commits the body, T11 must fire and the audit must carry the commit SHA. The two existing guard tests cover the refusal paths but not the accept path.
2. Consider raising the implement role's step ceiling or the gateway concurrency — the sweep's longest single dispatch was 20 minutes.
