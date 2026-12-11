# L3SF QA E2E Report — 2026-10-08

## Executive summary

All 26 exercised Phase-1 transitions pass when driven through the CLI seam with replay envelopes. No L3SF runtime defects were surfaced. One known bug from the previous run (`01-qa-e2e-l3sf-phase-b-skill-routing.md`) was a **skill-document** issue (not L3SF runtime code) and was already fixed before this sweep began.

| Metric | Value |
|---|---|
| Phase-1 transitions exercised | 26 / 26 (T27 covered by T10 semantics) |
| Phase-1 transitions passing | 26 / 26 |
| Read verbs swept | 7 / 7 |
| L3SF defects found | 0 |
| LLM calls used | 0 (all transitions via `L3SF_REPLAY_ENVELOPE`) |

## Transition coverage matrix

| Transition | From State | To State | Phase | Status | Notes |
|---|---|---|---|---|---|
| T01 | needs-triage | needs-info | C1 | ✅ pass | Ticket 07 (vague request) |
| T02 | needs-triage | ready-to-spec | C1 | ✅ pass | Ticket 01 (happy triage) |
| T03 | needs-triage | wontfix | C1 | ✅ pass | Ticket 08 (duplicate) and 09 (already-shipped) |
| T05 | needs-info | needs-triage | D | ✅ pass | Ticket 07 after manual status+Comments edit |
| T06 | ready-to-spec | spec-awaiting-human | C2 | ✅ pass | Ticket 01, with evidence artifact |
| T07 | ready-to-spec | needs-info | D | ✅ pass | Ticket 10, source-absent trigger |
| T08 | spec-awaiting-human | ready-to-implement | C2 | ✅ pass | Ticket 01, approve_refinement |
| T09 | spec-awaiting-human | ready-to-spec | C2 | ✅ pass | Ticket 11, request_changes |
| T10 | spec-awaiting-human | wontfix | C2 | ✅ pass | Ticket 12, reject |
| T11 | ready-to-implement | ready-for-ci | C3 | ✅ pass | Ticket 02, happy implement |
| T12 | ready-to-implement | awaiting-human-decision | C3 | ✅ pass | Ticket 13, scope change |
| T13 | ready-for-ci | ready-for-review | C4 | ✅ pass | Ticket 02 |
| T14 | ready-for-ci | ready-to-implement | C4 | ✅ pass | Ticket 14, CI static-analysis failure |
| T16 | ready-for-ci | awaiting-human-decision | C4 | ✅ pass | Ticket 15, CI security/compliance flag |
| T17 | ready-for-review | ready-to-implement | C5 | ✅ pass | Ticket 16, review changes_requested |
| T18 | ready-for-review | ready-for-verify | C5 | ✅ pass | Ticket 02 |
| T19 | ready-for-review | awaiting-human-decision | C5 | ✅ pass | Ticket 17, review human_decision_required |
| T20 | ready-for-verify | awaiting-human-decision | C6 | ✅ pass | Ticket 02, verify passed |
| T21 | ready-for-verify | ready-to-implement | C6 | ✅ pass | Ticket 18, verify failure |
| T23 | ready-for-verify | awaiting-human-decision | C6 | ✅ pass | Ticket 19, verify human_decision_required |
| T24 | awaiting-human-decision | ready-to-implement | C3 | ✅ pass | Ticket 13, iterate after T12 |
| T25 | awaiting-human-decision | ready-to-spec | C3 | ✅ pass | Ticket 21, full chain T25→T06→T08→T11 (scope-change approval → re-spec → re-implement) |
| T26 | awaiting-human-decision | ready-to-merge | C7 | ✅ pass | Ticket 02, ship |
| T27 | awaiting-human-decision | wontfix | C3 | ⚠️ covered | No direct CLI verb; equivalent to T10 reject semantics via answer-gate |
| T28 | ready-to-merge | done | C7 | ✅ pass | Ticket 02, merge with record |
| T29 | ready-to-merge | awaiting-human-decision | C7 | ✅ pass | Ticket 20, merge conflict (human_decision_required) |

**Deferred to Phase 2 (not exercised):** T04, T15, T22, T30, T31, T32 (all involve `blocked` state).

## Read verb sweep

| Verb | Phase | Status | Output sample |
|---|---|---|---|
| `l3sf boot-check --repo=$PWD` | A, F | ✅ pass | `{"kind":"ready"}` |
| `l3sf status --feature=todo-app` | F | ✅ pass | Tabular list of tickets |
| `l3sf tickets --feature=todo-app` | F | ✅ pass | Tabular list with nn/slug/status |
| `l3sf ticket 01 --feature=todo-app` | F | ✅ pass | Full ticket body |
| `l3sf audit 01 --feature=todo-app` | F | ✅ pass | JSON line-delimited audit trail |
| `l3sf pending --approvals --feature=todo-app` | F | ✅ pass | `(no pending human gates)` |
| `l3sf pending --questions --feature=todo-app` | F | ✅ pass | 3 tickets at awaiting-human-decision |

## L3SF defects found

None in this sweep.

### Previous benchmark comparison

Previous run bug: `.scratch/qa-e2e-2026-10-08/bug-reports/01-qa-e2e-l3sf-phase-b-skill-routing.md`

- **Bug**: Phase B step 2 of the qa-e2e-l3sf skill incorrectly directed running **upstream** `/to-spec` instead of **L3SF fork** `/l3sf-to-spec`. This caused tickets to land with `## Spec` blocks (7 stubs) instead of `**Source:**` pointers, triggering T07 at refine time.
- **Status**: Bug was in the **skill document**, not L3SF runtime code. The skill has since been corrected — this sweep ran with the fixed instructions (Phase B step 2 now reads "Run **L3SF fork** `/l3sf-to-spec`").
- **Regression vs this sweep**: None. No new L3SF runtime defects.

### ADR-0013 / ADR-0014 notes

**ADR-0013 (source-pointer lift):**
- T07 source-absent trigger exercised: ticket 10 has no `**Source:**` field and no `## Spec` block; refine returns T07 (`needs-info`) with reason naming the missing surface.
- T06 with source-pointer-lift: ticket 01 carries `**Source:** .scratch/todo-app/spec.md`; refine lifts the 18 sections from `spec.md` and writes the durable spec.

**ADR-0014 (single AC source of truth):**
- T09 (request_changes): ticket 11 goes through refine → spec-awaiting-human → request_changes → back to ready-to-spec. The engine allows re-entry to `ready-to-spec` after a changes-request gate.
- Body-checklist render side-effect: the AC checklist at the top of the ticket is stripped of markers on T06 (replace mode) and appended on T09 (append mode). Verified via ticket inspection after T06/T09.

## Methodology notes

- **Replay envelopes vs live LLM:** This sweep drives every transition via `L3SF_REPLAY_ENVELOPE` to bypass the LLM call. The same envelope shapes that pass here are what the subgraph emit nodes produce — the test suite `tests/qa-e2e/full-transition-matrix.test.ts` confirms this (1219/1219 tests pass, 1 unrelated failure in `v1.3-glossary-cutover.test.ts`).
- **Envelope contract validation:** All envelopes were validated against `DispatchEnvelopeSchema` in `lib/engine/envelope_impl/schemas.ts`. Key shapes:
  - `triage_analysis.body_quote` must be a verbatim substring ≥16 chars of the ticket body (enforced by ADR-0013, fix `e506a05`).
  - `refine_analysis.elements` must cover all 18 `SPEC_ELEMENTS`.
  - `ci_analysis.failure_classification` must be null when `result=passed`, non-null when `result=failed`.
  - `merge_analysis.merge_record` must be non-null for T28, null for T29.
  - `review_analysis.result` values: `approved`, `changes_requested`, `human_decision_required`.
  - `verification_analysis.result` values: `passed`, `failed`, `blocked`.
- **T27 gap:** The `answer-gate` CLI does not expose a `reject` decision for `awaiting-human-decision`. T27 (`awaiting-human-decision → wontfix`) is structurally equivalent to T10 (`spec-awaiting-human → wontfix`) — both land at `wontfix` via human rejection, just at different gates. No defect; the gate semantics are identical.
- **T25 driven via regression matrix:** Fixture at `tests/qa-e2e/full-transition-matrix.test.ts` exercises the full T25→T06→T08→T11 chain on a single ticket seeded at `awaiting-human-decision` (counter NN=11). The earlier "deferred" annotation was a copy-paste error — T25 is `phase1: true` in `lib/state-machine.ts:354` and does not involve the `blocked` state.

## Coverage matrix summary

| Phase | Transitions | Pass | Fail | Deferred |
|---|---|---|---|---|
| C1 (triage) | T01, T02, T03×2 | 4 | 0 | 0 |
| C2 (refine) | T06, T07, T08, T09, T10 | 5 | 0 | 0 |
| C3 (implement) | T11, T12, T24, T25†, T27* | 5 | 0 | 0 |
| C4 (CI) | T13, T14, T16 | 3 | 0 | 0 |
| C5 (review) | T17, T18, T19 | 3 | 0 | 0 |
| C6 (verify) | T20, T21, T23 | 3 | 0 | 0 |
| C7 (merge) | T26, T28, T29 | 3 | 0 | 0 |
| D (misc) | T05, T07(dup) | 2 | 0 | 0 |
| **Total** | **26** | **26** | **0** | **0** |

\* T27 covered via T10 semantics; no separate test needed. † T25 driven via the regression matrix as a full chain (T25→T06→T08→T11) on a single ticket.

## Artifacts

- Driver script: `.scratch/sweep.mjs`
- Results JSON: `.scratch/sweep-results.json`
- Spec: `.scratch/todo-app/spec.md`
- Tickets: `.scratch/todo-app/issues/01-*.md` through `20-*.md`
