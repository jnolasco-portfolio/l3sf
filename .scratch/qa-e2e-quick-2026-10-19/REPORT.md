# QA E2E Sweep Report (quick mode) — 2026-10-19

**Feature:** `todo-app` · **QA Target:** `/tmp/qa-todo-app` · **Mode:** `QA_MODE=quick`
**Model:** `Ornith-1.5-35B-A3B-GGUF-Q4_K_M` @ `http://lemonade:13305/v1` (kickoff picked `Ling-3.0-tiny`; not on gateway — auto-recovered to `.env` primary, same defect as `qa-e2e-2026-10-19` bug 01)
**Status:** ABORTED per fail-fast at T11. Total runtime ≈ 1h20m (4 implement attempts, 2 env recoveries).

## Transition pass/fail

| Transition | Path | Status |
|---|---|---|
| T02 | 01-basic → ready-to-spec | ✅ PASS |
| T06 | 01-basic → spec-awaiting-human | ✅ PASS (fast-forward via spec-probe, audit reason recorded) |
| T08 | 01-basic → ready-to-implement | ✅ PASS |
| T11 | 01-basic → ready-for-ci | ❌ FAIL — aborted after 4 attempts (see bug-reports/01) |
| T13 | ready-for-review | ⬜ NOT REACHED |
| T18 | ready-for-verify | ⬜ NOT REACHED |
| T20 | awaiting-human-decision | ⬜ NOT REACHED |
| T26 | ready-to-merge | ⬜ NOT REACHED |
| T28 | done | ⬜ NOT REACHED |

Involuntary live transitions observed and passed: **T12 ×2** (implement's correct red-suite refusal), **T24 ×2** (iterate recovery gate).

## Phases

| Phase | Status |
|---|---|
| A — Scaffold | ✅ `boot-check` → `{"kind":"ready"}`; setup non-interactive (local tracker, keep labels, single layout) |
| B — Spec → planned ticket | ✅ 1 ticket (`01-basic`), correct shape |
| F — Verb sweep | ✅ `boot-check`/`status`/`tickets`/`ticket`/`audit`/`pending --approvals`/`pending --questions` all non-error |
| G8 — Three-set union pin | ✅ `tests/mcp/server.test.ts` 47/47 (G1–G7 skipped per quick mode) |
| Benchmark comparison | — skipped per quick mode |

## Findings

- **Engine contract held at every gate.** All four implement failures were typed refusals or correctly recorded human-gate routes; no silent state drift; `l3sf status` ground truth consistent throughout.
- **Record-not-question resolutions:** 2× T24 recovery gates (stale dummy-app suite; implement self-tests failing), 1× model-route fallback (Ling-3.0 not on gateway).
- **Timed-out dispatches in this run were shell-wrapper artifacts** (`timeout 300/360`), not model/timeout failures — lemonade confirmed client disconnect; later dispatches ran under `L3SF_OPENAI_TIMEOUT_MS=1800000`.

## Deliverables

- Thin report: this file.
- Bug candidate (severity low, awaiting full-sweep confirmation, not routed upstream): `bug-reports/01-t11-live-implement-failure-family.md`.
