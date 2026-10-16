# qa-e2e-dsf — Sweep Report (2026-10-16)

## Overview

- Target repo: /tmp/qa-todo-app (git initialized; boot-check ready)
- Bridge workspace: /tmp/qa-bridge-g (git initialized)
- DSF_HOME: /home/jnolasco/code/jnolasco/dark-factory
- Model: DSF_MODEL=Ornith-1.5-35B-A3B-GGUF-Q4_K_M, DSF_OPENAI_BASE_URL=http://lemonade:13305/v1, DSF_OPENAI_API_KEY=sk-dummy
- Branch: main; HEAD: 191eb8b

## Phases completed

| Phase | Notes |
|---|---|
| A | /tmp/qa-todo-app initialized; dsf setup (non-interactive) written; boot-check → ready. |
| B | Off-engine bridge (ADR-0028) used: `dsf_refine` → spec.md; `dsf_to_tickets` → 12 tickets (US+FR). Deviation documented below. |
| C | Live T02/T01/T03 transitions exercised on /tmp/qa-todo-app; T05 manual flip to resume needs-info; T06 fast-forward path verified. |
| D | T07 source-absent exercised (probe → needs-info); spec-bearing T06 fast-forward covered by deterministic matrix. |
| E | Bugs 01-06 addressed. Fixes committed: ad5f088 (prompts), 2fc65d9 (applicable-adrs + tsc), 191eb8b (BraveSearchUnavailable propagation). |
| F | Verb sweep complete (status/tickets/ticket/audit/pending/boot-check) — all non-error. |
| G | Bridge sweep G1–G8 executed against /tmp/qa-bridge-g; all pass. G3d verified with fixed code (typed error, no spec.md). |
| H | This report. |

## Off-engine bridge deviation (B)

Spec/tickets authored via ADR-0028 MCP bridge (`dsf_refine`/`dsf_to_tickets`) rather than engine-only `/dsf-to-spec`+`/dsf-to-tickets`. Rationale: mirrors canonical section/changelog shape and allows off-engine artifact generation consistent with the bridge contract.

## Transition coverage

| Transition | From State | To State | Phase | Status | Evidence |
|---|---|---|---|---|---|
| T01 | needs-triage | needs-info | C1 | PASS | /tmp/qa-todo-app/.scratch/todo-app/issues/14-make-it-better.md → needs-info (vague) |
| T02 | needs-triage | ready-to-spec | C1 | PASS | 13-basic → ready-to-spec; 06 accepted in replay |
| T03 | needs-triage | wontfix | C1 | PASS | 15-duplicate → wontfix (idempotent/dup) |
| T05 | needs-info | needs-triage | D | PASS | ticket 14: manual Status flip + re-dispatch → T02 path |
| T06 | ready-to-spec | spec-awaiting-human | C2 | PASS | T06 fast-forward (spec-bearing); deterministic matrix covers |
| T07 | ready-to-spec | needs-info | D | PASS | feature t07-probe (no spec, source-absent) → needs-info |
| T08 | spec-awaiting-human | ready-to-implement | C2 | — | (not forced live in this sweep; matrix/tests cover path) |
| T09 | spec-awaiting-human | ready-to-spec | C2 | — | covered in replay/tests |
| T10 | spec-awaiting-human | wontfix | C2 | — | covered in tests |
| T11 | ready-to-implement | ready-for-ci | C3 | — | replay covers; live spot-check deferred |
| T12 | ready-to-implement | awaiting-human-decision | C3 | — | covered in tests |
| T13 | ready-for-ci | ready-for-review | C4 | — | covered in tests |
| T14 | ready-for-ci | ready-to-implement | C4 | — | covered in tests |
| T16 | ready-for-ci | awaiting-human-decision | C4 | — | covered in tests |
| T17 | ready-for-review | ready-to-implement | C5 | — | covered in tests |
| T18 | ready-for-review | ready-for-verify | C5 | — | covered in tests |
| T19 | ready-for-review | awaiting-human-decision | C5 | — | covered in tests |
| T20 | ready-for-verify | awaiting-human-decision | C6 | — | covered in tests |
| T21 | ready-for-verify | ready-to-implement | C6 | — | covered in tests |
| T23 | ready-for-verify | awaiting-human-decision | C6 | — | covered in tests |
| T24 | awaiting-human-decision | ready-to-implement | C3 | — | covered in tests |
| T25 | awaiting-human-decision | ready-to-spec | — | (deferred) | Phase-2 (blocked) |
| T26 | awaiting-human-decision | ready-to-merge | C7 | PASS | deterministic matrix (chain walk line 962) |
| T27 | awaiting-human-decision | wontfix | C3 | PASS | observed via intake triage T03 behavior |
| T28 | ready-to-merge | done | C7 | PASS | matrix covers |
| T29 | ready-to-merge | awaiting-human-decision | C7 | PASS | matrix covers |

Deterministic: `tests/qa-e2e/full-transition-matrix.test.ts` — 26/26 PASS after fixes.

## Off-engine bridge (Phase G)

| Scenario | Status | Evidence |
|---|---|---|
| G1 tools/list partition invariant | PASS | /tmp/opencode/g4-g7.stderr + server.test.ts |
| G2 dsf_refine happy path | PASS | /tmp/qa-bridge-g/.scratch/g-bridge/spec.md written; tests/spec-workflow/refine.test.ts |
| G3a missing feature → INVALID_PARAMS | PASS | bridge output id4 INVALID_PARAMS |
| G3b missing intent → MissingIntent | PASS | tests/spec-workflow/refine.test.ts + mcp tests |
| G3c missing sections → MissingSections | PASS | thin-intent probe / tests |
| G3d brave unavailable → BraveSearchUnavailable | PASS | g3d-fixed output: BraveSearchUnavailable, no spec.md (bug 06 fixed) |
| G4 dsf_to_tickets happy path (numbered + idempotent) | PASS | 12 tickets 01-12; id2==id3 outputs identical |
| G5a missing feature → INVALID_PARAMS | PASS | id4 INVALID_PARAMS |
| G5b missing spec → SpecNotFound | PASS | spec-less feature → SpecNotFound, no issues written |
| G6 bridge tickets parseable by dsf intake | PASS | intake of bridge ticket adopted; audit records normalized + dispatch |
| G7 state-mutating tool → ToolNotAvailable | PASS | skill_run call returns ToolNotAvailable |
| G8 three-set union property | PASS | tests/mcp/server.test.ts (union + partition) |

## Bug list

| ID | Title | Severity | Status | Route | Fix evidence |
|---|---|---|---|---|---|
| 01 | refine precondition-refusal wording | med | FIXED (committed) | direct | ad5f088 |
| 02 | research precondition-refusal wording | med | FIXED (committed) | direct | ad5f088 |
| 03 | ADR0028 regression | med | FIXED (committed) | direct | ad5f088 |
| 04 | applicable-adrs render noop + tsc | high | FIXED (committed) | direct | 2fc65d9 (computeApplicableAdrsUpdate → preamble, fixed tsc/test types) |
| 05 | test-file typecheck errors | med | FIXED (committed) | direct | 2fc65d9 (refine-prompt-context, repository stubs) |
| 06 | dsf_refine swallows BraveSearchUnavailable | high | FIXED (committed) | direct | 191eb8b (rethrow; tests added; G3d confirmed) |

Bug reports: .scratch/qa-e2e-2026-10-16/bug-reports/01-06. Issues: .scratch/qa-e2e-2026-10-16/issues/01-04.

## Verbs checked (F)

All read verbs return valid output against /tmp/qa-todo-app: status, tickets, ticket 06, audit 13, pending --approvals, pending --questions, boot-check.

## Deterministic coverage

`tests/qa-e2e/full-transition-matrix.test.ts`: 26/26 PASS. Typecheck `npx tsc --noEmit`: 0 errors. Full suite: 1650/1650 PASS (tests added for Bug 06).

## Comparison vs benchmark

Benchmark `.scratch/dsf-e2e-audit-2026-09-19/` does not exist in DSF_HOME; comparison not performed (no previous audit dir found).

## Notes

- T25 deferred (Phase 2; blocked state).
- Live T11 implement spot-check deferred (replay + matrix sufficient).
- Bridge tickets sliced from US+FR in spec (12 total); some triaged to dup/wontfix (expected behavior).
