# L3SF QA — quick sweep, Ling rerun (2026-10-20)

- **Target:** `/tmp/qa-todo-app` (rebuilt after a host restart wiped `/tmp` mid-sweep), feature `todo-app`, ticket `03` (FR-1 CLI)
- **Model route:** `Ling-3.0-tiny-GGUF-Q8_0` for the first three dispatches, then `Ornith-1.5-35B-A3B-GGUF-Q4_K_M` after Ling's verdict; `L3SF_OPENAI_TIMEOUT_MS=1800000`
- **Mode:** `QA_MODE=quick` — happy-path corridor only, fail-fast
- **Engine fixes in force at start:** `8f683be`, `008a8ff` (10-19 merges); eight more landed during this sweep (below)
- **Total:** ~9 h wall clock (one host restart, 21 implement/verify dispatches, 11 upstream fixes)

## Corridor (ticket 03)

| Transition | Status | Evidence |
|---|---|---|
| T02 needs-triage → ready-to-spec | ✅ | `logs/rerun3-t02.log` |
| T06 → spec-awaiting-human | ✅ | `logs/rerun3-t06.log` (ADR-0020 spec-probe fast-forward) |
| T08 → ready-to-implement | ✅ | `logs/rerun3-t08.log` |
| T11 → ready-for-ci | ✅ | `logs/rerun3-t11-g.log` — commit `4ba7c0e` (after 6 failed attempts, each traced to a fixed defect) |
| T13 → ready-for-review | ✅ | `logs/rerun3-t13.log` |
| T18 → ready-for-verify | ✅ | `logs/rerun3-t18.log` |
| T20 → awaiting-human-decision | ✅ | `logs/rerun3-t20-d.log` (after 3 refusals) |
| T26 → ready-to-merge | ✅ | `logs/rerun3-t26.log` (sweep stood in as the human approver) |
| T28 → done | ✅ | `logs/rerun3-t28.log` |

Also driven: **T03** (`wontfix`) on ticket 01 — the triage agent judged the CLI user-story ticket a duplicate of FR-1; the engine then refused the follow-ups correctly (`TICKET_TERMINAL`, `TICKET_NOT_AT_HUMAN_GATE`).

## Phase F — read verbs

`status`, `tickets`, `ticket`, `audit`, `pending --approvals`, `pending --questions`, `boot-check` — all return valid output; no pending gates at the end. **Phase G8** — `tests/mcp/server.test.ts` 48/48, including the three-set union pin.

## Bugs found and fixed (all upstream-routed: ticket → branch → TDD → two-axis review → `--no-ff` merge)

| # | Defect | Fix / merge |
|---|---|---|
| 05 | `bin/l3sf-mcp.ts` exited on stdin EOF, killing in-flight `l3sf_refine` responses | `ad14eb7` / `2859a12` |
| 06 | implement envelopes re-quoted prior dispatches' findings as their own state | `948a49f` / `b737b10` |
| 07 | implement subgraph fabricated `commit-abc1234` evidence refs on commit-less envelopes | `3cf856b` / `e2788b9` |
| 08 | "honest no-changes" let implement exit before writing code | `1d2d383` / `3346c3b` |
| 09 | write_todo planning budget counted cumulative calls (killed legitimate grounding) | `cd93887` / `562a072` |
| 10 | `ENVELOPE_PARSE_FAILED` surfaced no model output | `a627862` / `b1ff087` |
| 11 | implement prompt never pinned the T11 envelope invariants (`scope_change_reason: null`) | `67531c2` / `80ea419` |
| 12 | review/verify prompts demanded hashes no wired tool can compute | `75cadeb` / `b53ae7e` |
| 13 | the grounding fallback was unsatisfiable — a workspace-rooted search cannot discover `node_modules` | `2d34f94` / `eb41629` |
| 14 | a dispatch that landed no commit had no legal envelope | `0494520` / `f4144a4` |

Each has a bug report under `bug-reports/` and an upstream ticket under `.scratch/<feature>/issues/`.

## Round 2 — ticket 04 (FR-2 HTTP API)

Same protocol, same route (Ornith), all eight fixes in force. The tree is no longer greenfield: the CLI implementation from ticket 03 is committed (`4ba7c0e`), so ticket 04 adds `src/server.ts` + `tests/server.test.ts` on top of existing code.

| Transition | Status | Evidence |
|---|---|---|
| T02 (ticket 02) | ✅ T03 → `wontfix` | `logs/r4-triage-02.log` — the HTTP-client user story is a duplicate of FR-2, same overlap pattern as ticket 01 vs 03. |
| T02 (ticket 04) | ✅ → `ready-to-spec` | `logs/r4-triage-04.log` |
| T06 / T08 | ✅ | `logs/r4-t06.log`, `logs/r4-t08.log` |
| T11 (a) | ❌ step ceiling | `logs/r4-t11-a.log` — all 40 steps went into grounding: "context7 isn't wired… fall back to reading the installed `node_modules` types" → "node_modules isn't present yet" (false) → installed deps through the test tool → then repeated `search_files` calls hunting for express's `.d.ts` (steps 29-39). Engine fact: `LocalWorkspace.listFiles` skips `node_modules`, and `search_files`/`search_content` are built on it, so a workspace-rooted search cannot discover it. No code written, no commit. |
| bug 13 | FIXED | `implement-grounding-node-modules-path/01`: fix `2d34f94`, merge `eb41629` — the grounding fallback now reads package files by explicit path (`package.json` → version/`exports`/`types` pointer, possibly `.d.cts`; `@types/<name>/index.d.ts` when the package ships no types, as express does). Review fold-ins corrected an overstated engine claim (a search *scoped* to `node_modules/<name>` does work) and the wrong types pointer. |
| T11 (b) | ❌ step ceiling | `logs/r4-t11-b.log` — the grounding fix worked (real implementation by step 30: `src/server.ts` written, 405 handling, store-mutation bugs), but the 40-step ceiling cut it at step 39, one step before the commit. Paid work left on disk. |
| bug 14 | FIXED | `implement-no-commit-envelope-pairing/01`: fix `0494520`, merge `f4144a4` — `scope_change: false` asserts a landed commit, so a commit-less dispatch reports `scope_change: true` with its reason and the T12 frame; the no-changes list sanctions the hard-stop case and names the human remedy (`iterate`, not `approve_scope_change`); the corrective prompt ties a null `commit_sha` to `scope_change: true`. The first draft contradicted the adjacent no-changes bullets — review caught it and the fold-in reconciled them. |
| T11 (c) | ✅ T11 → ready-for-ci | `logs/r4-t11-c.log` — 21 steps, `commit_calls=1`, commit `4c51018` (one commit for the ticket, the per-ticket rule honored). |
| T13 → ready-for-review | ✅ | `logs/r4-t13.log` |
| T18 → ready-for-verify | ✅ | `logs/r4-t18.log` (two-axis review, approved) |
| T20 → awaiting-human-decision | ✅ T23 (honest block) | `logs/r4-t20.log` — verification ran 17/17 `node --test` green against commit `4c51018`; every criterion this ticket committed (AC-8..AC-12 plus the 404/405 edge cases) passed and the CLI criteria AC-1..AC-7 still pass. AC-13 (malformed `.todo.json`) implements FR-4 and belongs to ticket 06 — recorded `not_run`, result `blocked`, routed via T23 for a human decision. The T18 review independently classified the storage-error path as non-blocking and out of this ticket's scope. |
| T26 → ready-to-merge | ✅ | `logs/r4-t26.log` (sweep approver: ship — AC-13 is FR-4's scope; it gets exercised when ticket 06 lands) |
| T28 → done | ✅ | `logs/r4-t28.log` — ticket 04 closed. |

- **Ling-3.0-tiny-GGUF-Q8_0** — three implement dispatches, three distinct failure modes (fabricated `commit_sha` → `DISPATCH_REJECTED`; `run_tests`-as-mkdir spiral → `TOOL_LOOP_BUDGET_EXHAUSTED`; length truncation → `ENVELOPE_PARSE_FAILED`). Every refusal was typed, honest, and left the ticket unchanged. **Not sweep-capable on greenfield T11.** Small-probe vetting still does not predict envelope-sized performance; a vet must include one envelope-sized structured-output round.
- **Ornith-1.5-35B-A3B-GGUF-Q4_K_M** — capable of the full corridor, but only after the eight engine/prompt fixes above; each failure it hit was a specific gap in the prompt or the engine, not model noise. It twice reported a verification verdict inconsistent with its own criteria, and the orchestrator's contract guards refused both times.

## Round 2 outcome (ticket 04)

The second round started from a non-greenfield tree (the CLI implementation from ticket 03 was committed) and needed three more upstream fixes to close: the grounding fallback was unsatisfiable (13), a commit-less dispatch had no legal envelope (14), and the 40-step ceiling is the binding constraint for a server-side ticket. With the fixes in force, ticket 04 reached `done` in 10 dispatches, and the verify role took the honest-block route (T23) because AC-13 belongs to FR-4 / ticket 06.

## Records (not defects)

- The bridge binary answers calls **concurrently**; a client that pipelines dependent calls races. Ordering is the client's job.
- `context7_query` is `notWired` in the Engine's tool set (the off-engine bridge has a live context7) — the implement grounding always falls back to the installed package types.
- The bridge slicer emits one ticket per user story **and** per functional requirement, so ticket 01 overlaps ticket 03; triage resolves it (T03 `wontfix`).
- `answer-gate --rationale` reaches the next dispatch's context and the implement agent acted on it — the lever that turned the first T11 attempt from a false "node_modules empty" stop into real work.
- The ticket carries four implementation commits (`a2d0545`, `019de7a`, `3a9b053`, `4ba7c0e`) from the successive re-dispatches; bug 11 prevents future accumulation but cannot rewrite that history.

## Residual (recorded, not fixed)

- A transient (non-reproducible) blocker sits outside the no-changes definition (bounded worst case: a mis-routed T12).
- Under `L3SF_TRACE_TOOL_LOOP=1` the trace lines precede the refusal JSON, so the drive verb's first-stderr-line parse only holds with the flag off (pre-existing).
