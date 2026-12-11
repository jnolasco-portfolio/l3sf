# QA E2E Re-run Report (quick mode) — 2026-10-19/20 (T11 resume, completed corridor)

**Feature:** `todo-app` · **QA Target:** `/tmp/qa-todo-app` · **Mode:** `QA_MODE=quick` (fail-fast, resumed)
**Model:** `Ornith-1.5-35B-A3B-GGUF-Q4_K_M` @ `http://lemonade:13305/v1`, `L3SF_OPENAI_TIMEOUT_MS=1800000`
**Baseline:** grew from `main` @ `5f5a9d3` → two fix merges landed mid-sweep: `8f683be` (implement envelope frame pin), `008a8ff` (role-gate write_todo directive).
**Ticket:** `01-basic` — final status **`done`** (audit through `evt-dispatch-0022`, commits `0c8a41b` + `b92f962`).

## Result: CORRIDOR COMPLETE

| Transition | Path | Status |
|---|---|---|
| T02 | 01-basic → ready-to-spec | ✅ (prior sweep, audit-recorded) |
| T06 | 01-basic → spec-awaiting-human | ✅ (prior sweep, audit-recorded) |
| T08 | 01-basic → ready-to-implement | ✅ (prior sweep, audit-recorded) |
| T11 | 01-basic → ready-for-ci | ✅ PASS — attempt 5, real commit `0c8a41b`, 17 tests green |
| T13 | ready-for-ci → ready-for-review | ✅ PASS ×2 (initial + refreshed binding) |
| T18 | ready-for-review → ready-for-verify | ✅ PASS ×2 |
| T23 | ready-for-verify → awaiting-human-decision | ✅ PASS (honest blocked: AC13 not_run) |
| T20 | ready-for-verify → awaiting-human-decision | ✅ PASS (13/13 ACs verified on `b92f962`) |
| T24 | awaiting-human-decision → ready-to-implement | ✅ ×4 (iterate recovery gates) |
| T12 | ready-to-implement → awaiting-human-decision | ✅ ×3 (honest scope-change routes) |
| T26 | awaiting-human-decision → ready-to-merge | ✅ PASS (ship) |
| T28 | ready-to-merge → done | ✅ PASS |

Involuntary transitions all landed typed and state-safe: envelope parse (Ling), freshness guard (Ornith stale observation), budget exhaustion (`TOOL_LOOP_BUDGET_EXHAUSTED`, trigger `write_todo_loop`, steps=12, commit_calls=0).

## Answer to the re-run question (handoff O1)

The T11 failure family was **three distinct fronts**, all closed:

1. **Untyped surfacing** — fixed pre-handoff (`b07815c`): verified live (every refusal in this sweep names its family, trigger, and counters).
2. **Envelope frame contract** — `l3sf-implement.md` never pinned `current_state_observed`/`agent`/`kind`/frame `status`, and listed analysis-slot fields that do not exist (`commits[]`, `files_touched`, `tdd_seams`, `agent_result`). Fixed in ticket `implement-frame-pin/01` → merge `8f683be`. Verified live: attempts 2–5 produced parseable, gate-passing envelopes.
3. **Cross-role directive leak** — the write_todo budget-exhaustion directive (refine-specific, `{{SPEC_PATH}}`) was injected into an implement dispatch; the agent correctly refused it as a role conflict. Fixed in ticket `write-todo-directive-leak/01` → merge `008a8ff` (role-gated; refine wording verbatim, wiring pinned at source level).

Fourth front (behavioral, not a bug): **greenfield step-debt** — a clean baseline forces "discover harness + implement + test" inside one 40-step loop. `qa-e2e-2026-10-16-full-rerun` bug 05 documented this and its remedy (re-dispatch with exploratory work already paid); the quick sweep's clean-baseline reset removed the paid scaffold, which is why the first 4 attempts stalled. Attempt 5, resuming attempt 4's on-disk work, landed green immediately and honestly (36 steps, 1 commit). The binding-refresh corridor (T23 → T24 → refreshed T11 `b92f962` completing AC13 → verified) also ran live, matching the 10-17 sweep's precedent.

## Bugs found and routed this sweep

| # | Finding | Disposition |
|---|---|---|
| 02 | Refusal reason doubles the typed prefix (cosmetic) | open, `.scratch/qa-e2e-quick-2026-10-19-rerun/bug-reports/02-t11-refusal-double-prefix.md` |
| 03 | Implement frame fields unpinned + stale field names in `l3sf-implement.md` | **FIXED** — ticket `.scratch/implement-frame-pin/issues/01-...` (upstream flow: TDD pin tests, parallel two-axis review, amendment for 5 findings, merge `8f683be`) |
| 04 | write_todo budget directive refine-specific but injected for all roles | **FIXED** — ticket `.scratch/write-todo-directive-leak/issues/01-...` (review caught the refine-caller wiring gap that would have made the fix dead code; source-level wiring pin added; merge `008a8ff`) |

Model-route findings: Ling-3.0-tiny passed small chat/tool probes but failed the big implement envelope (`ENVELOPE_PARSE_FAILED`) — vet gap recorded (care point: include one envelope-sized structured-output round before pinning a model). Ornith confirmed capable (live T11 ×4 precedent in `.scratch/qa-e2e-2026-10-17/REPORT.md`).

## Phase F verb sweep (final)

`status`, `tickets`, `ticket 01`, `audit 01`, `pending --approvals`, `pending --questions`, `boot-check` — all non-error; pending gates empty; boot-check `{"kind":"ready"}`.

## Phase G (quick scope)

G8 three-set union pin: ✅ 47/47 (`tests/mcp/server.test.ts`).

## Deviations (record-not-question)

- Sweep resumed at T11 (T02/T06/T08 audit-recorded from the prior sweep).
- Ling route per kickoff (later reverted to Ornith; verdict recorded above).
- T11 residue archived, not deleted: `/tmp/qa-todo-app-residue-2026-10-19/`.
- Deps pre-seeded for the corridor (`express@5.3.0`, `zod@4.6.7`) after the agent's env `ENOTFOUND` proved transient; node_modules untracked.
- T23 resolved via T24 iterate (binding-refresh corridor) rather than shipping with a `not_run` criterion, per the never-pass-with-a-blocked-criterion rule; T26 ship once AC13 was genuinely exercised.
- `L3SF_TRACE_TOOL_LOOP=1` used on two dispatches for forensics.

## Care notes for future sweeps

- Quick mode's tree-cleanup must preserve any on-disk implement artifacts; they are paid step-debt, not junk (matching bug `qa-e2e-quick-2026-10-19/01`'s contributing-factor note).
- Expect the first implement dispatch on a clean greenfield to burn the harness-discovery budget (bug `qa-e2e-2026-10-16-full-rerun/05`); a re-dispatch after its partial work is the sanctioned path.
- The `write_todo_loop` budget (4) is tuned for refine; legitimate implement planning can trip it. Typed refusal is correct; a plain re-dispatch resolves it (there was no directive leak — the role-gate fix already landed).
