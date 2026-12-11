# Round 3 — tickets 05, 06, 07 (2026-10-20)

Continuation of `qa-e2e-quick-2026-10-20-ling`. Same target (`/tmp/qa-todo-app`), same route (Ornith-1.5-35B-A3B-GGUF-Q4_K_M @ `http://lemonade:13305/v1`, `L3SF_OPENAI_TIMEOUT_MS=1800000`), same quick-mode corridor. Report: `REPORT-r3.md`.

## Before the round

- **Engine:** `main` @ `f4144a4` at the start of the round; the ticket-04 verification-pin defect (bug 15) was routed upstream and landed during the round: fix `4e8d146`, merge `ee3fad6` (`t11-commit-completeness/01`).
- **Target state:** tickets 01/02 `wontfix` (slice duplicates), 03/04 `done`, 05/06/07 `needs-triage`. Commits through `4c51018` (ticket 04) plus the operator commit `bda68e4` for the file ticket 04's dispatch left uncommitted (`tests/server.test.ts`).
- **Operator actions:** `tests/server.test.ts` committed to the target as `bda68e4`; the sweep's throwaway helper scripts (`_mk.mjs`, `_patch*.mjs`, `_probe*.mjs`, `_check.mjs`) and the runtime `.todo.json` removed so the tree carries no noise into the next dispatch. After ticket 06, the implement role's scratch files (`_probe.mjs`, `_probe.out`, `_restore.mjs`, `_rm_test.mjs`) were removed the same way before ticket 07.

## Upstream fixes landed this round

| Defect | Fix / merge | Ticket |
|---|---|---|
| 15 — the T11 commit did not carry the implementation, so the exact-commit pin described a tree the commit could not reproduce | `4e8d146` / `ee3fad6` | `t11-commit-completeness/01` |
| 16 — the verify envelope cited an inherited audit artifact id | `a9d2edb` / `8f6bff2` | `verify-audit-evidence-ids/01` |
| 17 — an implement dispatch overwrote merged work from earlier tickets | `1cd9203` / `d46d90d` | `implement-no-destructive-overwrite/01` |

Bug 18 (the prompt's Binding-refresh path is unreachable under the T11 newness guard) is open and needs an operator decision — see the bug report for the two ways to reconcile it.

## Ticket 05 — FR-3, Express serves static assets

T02 → T06 → T08 → ready-to-implement, then three implement dispatches (T12 twice: a false work claim with a placeholder SHA, then a stop on the write_todo planning budget; T11 on the third: commit `3ce5228` carrying all five files) → T13 → T18 → T20 (first refused on stale evidence, second passed at the pin `3ce5228`, 19/19 green) → T26 → T28 done.

**Spec observation (record, not a defect):** FR-3 carries no acceptance criterion — the spec lists AC-1..AC-13, none covering the static assets — so the bridge's ticket 05 ships with an empty checklist and the verify role invented a criterion id (`FR-3`).

## Ticket 06 — FR-4, malformed `.todo.json` (exercises AC-13)

T02 → T06 → T08, then three implement dispatches: dispatch 1 hit the 40-step ceiling after rewriting four committed files (destroying tickets 03/04/05's merged work — bug 17) and stopped honestly; dispatch 2 restored the files and left the correct AC-13 change on disk but ended with a placeholder SHA (`0000000`), refused by the newness guard; dispatch 3 committed the three files as `5a94e15`. → T13 → T18 → T20 (AC-13 exercised and passed — it was `not_run` in both earlier rounds; all 16 criteria passed, 21/21 green) → T26 → T28 done.

## Ticket 07 — FR-5, missing file

T02 → T06 → T08, then two implement dispatches: dispatch 1 spent fifteen steps on git archaeology and pinned the spawn-time HEAD (refused by the newness guard — bug 18); dispatch 2 did the legitimate binding refresh (the ticket body was the only in-scope file missing from HEAD) and committed it as `7510002`. → T13 → T18 → T20 (18 criteria passed at the pin `7510002`) → T26 → T28 done.

## Protocol notes for the next session

- **`answer-gate --rationale` is the lever that made every stall converge.** Every T12 in this round was resolved by a rationale that named the concrete next action ("commit these three files", "do not call write_todo again", "the implementation is already on disk"). The rationale reaches the next dispatch's context and the model acts on it.
- **The model stops on the write_todo planning-budget directive without writing code.** The directive says to proceed to the terminal action; the model read "your planning budget for this dispatch is exhausted" as a stop and emitted a T12. The T12 was honest (it named the cause), but it was not a sanctioned hard stop: the prompt sanctions an exhausted *tool-loop* budget, and the directive itself says to keep going. A candidate prompt fix.
- **The model can destroy merged work with `write_file`** and will not notice until it diffs the tree. Fixed this round at both homes (the prompt's tool-choice bullet and the tool's own description).
- **The model can pin a SHA it did not produce** (`PLACEHOLDER`, `0000000`). The parse and newness guards refuse both; no state damage.
- **The step ceiling is still the binding constraint** — two implement dispatches died at 40 steps, one with the correct work on disk and no commit. The paid-work re-dispatch remains the remedy.
