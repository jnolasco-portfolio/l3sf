# L3SF QA — quick sweep, round 3 (tickets 05, 06, 07), 2026-10-20

Continuation of `.scratch/qa-e2e-quick-2026-10-20-ling/REPORT.md` (rounds 1 and 2: ticket 03 / FR-1 CLI, ticket 04 / FR-2 HTTP API). Same target (`/tmp/qa-todo-app`), same route (Ornith-1.5-35B-A3B-GGUF-Q4_K_M @ `http://lemonade:13305/v1`, `L3SF_OPENAI_TIMEOUT_MS=1800000`), same quick-mode corridor.

## Before the round

- **Engine:** `main` @ `f4144a4` at the start. The round's first task was the ticket-04 verification-pin defect (bug 15), routed upstream and landed during the round.
- **Target:** tickets 01/02 `wontfix` (slice duplicates), 03/04 `done`, 05/06/07 `needs-triage`. Commits through `4c51018` (ticket 04).
- **Operator action:** `tests/server.test.ts` — the file ticket 04's dispatch left uncommitted — was committed to the target as `bda68e4` so the round started from a clean tree. The sweep's throwaway helper scripts and the runtime `.todo.json` were removed.

## Engine fixes landed this round

| Defect | Fix / merge | Site |
|---|---|---|
| 15 — the T11 commit did not carry the ticket's implementation, so the exact-commit pin described a tree the commit could not reproduce | `4e8d146` / `ee3fad6` | `t11-commit-completeness/01` |
| 16 — the verify envelope cited an artifact id it did not produce (the audit's inherited ids) | `a9d2edb` / `8f6bff2` | `verify-audit-evidence-ids/01` |
| 17 — an implement dispatch overwrote merged work from earlier tickets | `1cd9203` / `d46d90d` | `implement-no-destructive-overwrite/01` |

## Round 3 — ticket 05 (FR-3, static assets)

| Transition | Status | Evidence |
|---|---|---|
| T02 needs-triage → ready-to-spec | ✅ | `logs/r3-t05-triage.log` |
| T06 → spec-awaiting-human | ✅ | `logs/r3-t05-resume.log` (ADR-0020 spec-probe fast-forward) |
| T08 → ready-to-implement | ✅ | `logs/r3-t05-t08.log` |
| T11 (a) | ❌ T12 | `logs/r3-t05-t11.log` — the envelope claimed the implementation (`files_changed: public/app.js, public/index.html, src/server.ts, tests/server.test.ts`) with `commit_sha: "PLACEHOLDER"`; nothing was written and no commit landed. The parse refused the placeholder SHA, and the corrective round honestly reported the dispatch had not done the work → T12. |
| T11 (b) | ❌ T12 | `logs/r3-t05-t11b.log` — the model spent steps 5–11 on the `write_todo` grounding items and stopped with "the planning budget for this dispatch was exhausted before the write loop ran". The write_todo ceiling's directive says to proceed to the terminal action; the model read it as a stop. |
| T11 (c) | ✅ → ready-for-ci | `logs/r3-t05-t11c.log` — 39 steps, 1 commit, `3ce5228` carrying all five files (ticket body, `public/app.js`, `public/index.html`, `src/server.ts`, `tests/server.test.ts`). The sweep's `iterate` rationale (no `write_todo`, do the red-green cycle, one commit) was the lever. |
| T13 → ready-for-review | ✅ | `logs/r3-t05-t13.log` (CI inline) |
| T18 → ready-for-verify | ✅ | `logs/r3-t05-t18.log` |
| T20 (a) | ❌ refused | `logs/r3-t05-t20.log` — "transition T20 references stale evidence: some evidence_refs do not resolve to artifacts produced in this agent_result". The verify envelope cited an id inherited from the audit (bug 16). |
| T20 (b) | ✅ → awaiting-human-decision | `logs/r3-t05-t20b.log` — FR-3 verified at the pin `3ce5228`, suite 19/19 green, criterion `FR-3=passed`. |
| T26 → ready-to-merge | ✅ | `logs/r3-t05-t26.log` (sweep approver) |
| T28 → done | ✅ | `logs/r3-t05-t28.log` — ticket 05 closed. |

**Record (not a defect):** FR-3 has no acceptance criterion in the spec — `## Testable Acceptance Criteria` lists AC-1..AC-13, none of which covers the static assets — so the bridge's ticket 05 ships with an empty checklist and the verify role invented a criterion id (`FR-3`) for the requirement text.

## Round 3 — ticket 06 (FR-4, malformed `.todo.json` — exercises AC-13)

| Transition | Status | Evidence |
|---|---|---|
| T02 → ready-to-spec | ✅ | `logs/r3-t06-triage.log` |
| T06 → spec-awaiting-human | ✅ | `logs/r3-t06-resume.log` |
| T08 → ready-to-implement | ✅ | `logs/r3-t06-t08.log` |
| T11 (a) | ❌ T12 (step ceiling) | `logs/r3-t06-t11.log` — 40 steps, no commit. The dispatch had rewritten `src/cli.ts`, `src/server.ts`, `src/storage.ts` and both test files, destroying the merged work of tickets 03/04/05; the model caught it at the ceiling and stopped honestly (bug 17). |
| T11 (b) | ❌ refused | `logs/r3-t06-t11b.log` — the restored, correct AC-13 change was on disk, but the dispatch ended at the 40-step ceiling with `commit_sha: "0000000"` (a placeholder). The T11 newness guard refused it: "does not resolve to a commit object in the worker tree's repo". |
| T11 (c) | ✅ → ready-for-ci | `logs/r3-t06-t11c.log` — 28 steps, 1 commit, `5a94e15` (the AC-13 change in `src/server.ts`, `tests/cli.test.ts`, `tests/server.test.ts`). The sweep's rationale named the three files to commit and forbade a placeholder SHA. |
| T13 → ready-for-review | ✅ | `logs/r3-t06-t13.log` (CI inline, 1 step) |
| T18 → ready-for-verify | ✅ | `logs/r3-t06-t18.log` |
| T20 → awaiting-human-decision | ✅ | `logs/r3-t06-t20.log` — **AC-13 exercised and passed** (it was `not_run` in both earlier rounds). All 16 criteria (AC-1..AC-13, NFR-1, NFR-2) passed at the pin `5a94e15`; suite 21/21 green. |
| T26 → ready-to-merge | ✅ | `logs/r3-t06-t26.log` |
| T28 → done | ✅ | `logs/r3-t06-t28.log` — ticket 06 closed. |

**Record (not a defect):** the implement role leaves scratch helper files at the repository root (`_probe.mjs`, `_restore.mjs`, `_rm_test.mjs`). The app's own test script scopes to `tests/*.test.ts`, so CI was unaffected; a bare `node --test` in the repo root collects `_rm_test.mjs` and fails on it. The commit-completeness guard does not flag root-level untracked files (a documented limitation of the classifier), so the files survive the commit.

## Round 3 — ticket 07 (FR-5, missing file)

| Transition | Status | Evidence |
|---|---|---|
| T02 → ready-to-spec | ✅ | `logs/r3-t07-triage.log` |
| T06 → spec-awaiting-human | ✅ | `logs/r3-t07-resume.log` (ADR-0020 spec-probe fast-forward) |
| T08 → ready-to-implement | ✅ | `logs/r3-t07-t08.log` |
| T11 (a) | ❌ refused | `logs/r3-t07-t11.log` — 30 steps of git archaeology, then a T11 envelope pinning the spawn-time HEAD `5a94e15`. The newness guard refused: "create_commit never produced a new commit in this dispatch" (bug 18: the prompt's Binding-refresh path is unreachable). |
| T11 (b) | ✅ → ready-for-ci | `logs/r3-t07-t11b.log` — a legitimate binding refresh: FR-5's behaviour is already implemented and covered by AC-2, the only in-scope file missing from HEAD was the ticket body, and the dispatch committed it as `7510002` on top of HEAD. |
| T13 → ready-for-review | ✅ | `logs/r3-t07-t13.log` (CI inline) |
| T18 → ready-for-verify | ✅ | `logs/r3-t07-t18.log` |
| T20 → awaiting-human-decision | ✅ | `logs/r3-t07-t20.log` — all 18 criteria passed at the pin `7510002` (AC-1..AC-13, FR-5, NFR-1, NFR-2), suite 21/21 green. |
| T26 → ready-to-merge | ✅ | `logs/r3-t07-t26.log` (sweep approver) |
| T28 → done | ✅ | `logs/r3-t07-t28.log` — ticket 07 closed. |

**Record (not a defect):** the implement role has no instruction that the commit topology is not its decision. Before pinning HEAD it spent fifteen consecutive steps on `inspect_git_diff` / `run_tests` / `read_file` trying to decide whether HEAD was a merge commit and whether it could amend it. The step ceiling is the only backstop; the sweep's `answer-gate` rationale ended the loop.

## Phase F — read verbs

`status`, `tickets`, `ticket`, `audit`, `pending --approvals`, `pending --questions`, `boot-check` — all return valid output. No pending gates at the end. Ticket states: 01/02 `wontfix` (slice duplicates), 03–07 `done`.

## Guard-layer behaviour across round 3

Every misbehaviour was caught by a typed refusal, and no ticket state was damaged:

- a placeholder SHA (`PLACEHOLDER`, `0000000`) → the parse/newness guard refused it;
- a false work claim (files listed that were never written) → the corrective round and the SHA check caught it;
- an envelope citing an inherited artifact id → the stale-evidence guard refused it;
- a dispatch that stopped without doing the work → the T12 frame was honest and the ticket was recoverable through the `iterate` path.

The commit-completeness guard did not fire in round 3: the two dispatches that landed commits both carried every file their implementation needed. (It was exercised off-line against the sweep's own target: for base commit `4c51018` the drift set is exactly `['tests/server.test.ts']` — the file ticket 04's dispatch left uncommitted; against the target's current HEAD the drift set is empty.)

## Bugs found this round

| # | Defect | Fix / merge | Status |
|---|---|---|---|
| 15 | The T11 commit did not carry the ticket's implementation, so the exact-commit pin described a tree the commit could not reproduce | `4e8d146` / `ee3fad6` | FIXED |
| 16 | The verify envelope cited an artifact id it did not produce (the audit's inherited ids) | `a9d2edb` / `8f6bff2` | FIXED |
| 17 | An implement dispatch overwrote merged work from earlier tickets | `1cd9203` / `d46d90d` | FIXED |
| 18 | The prompt's Binding-refresh path is unreachable — the T11 newness guard refuses both shapes (pin the spawn HEAD, amend) | — | OPEN, **operator decision** (engine: let the guard accept an amended HEAD; prompt: state the new-commit-on-top behaviour) |

Each has a bug report under `bug-reports/` and, for the three fixed ones, an upstream ticket under `.scratch/<feature>/issues/`.

## Residual (recorded, not fixed)

- The step ceiling (`STEP_CEILING = 40`) is still the binding constraint: two of this round's implement dispatches died there (ticket 06 dispatch 1 — after it destroyed merged work; ticket 06 dispatch 2 — with the correct change on disk and no commit). The paid-work re-dispatch is still the sweep's remedy.
- The implement role leaves scratch helper files at the repository root (`_probe.mjs`, `_restore.mjs`, `_rm_test.mjs`, `git-check.mjs`). The app's test script scopes to `tests/*.test.ts`, so CI was unaffected, but a bare `node --test` in the repo root collects `_rm_test.mjs` and fails on it. The commit-completeness classifier does not flag root-level untracked files (a documented limitation), so they survive the commit.
- The verify role can cite an artifact id it did not produce; the guard refuses and the re-dispatch passes. Fixed this round by the prompt fold-in, but the underlying exposure (the role reads ids it must not cite) is unchanged.
- The malformed-JSON path returns JSON.parse's message, not zod-formatted details — a dummy-app detail the review raised as non-blocking, not an engine defect.
