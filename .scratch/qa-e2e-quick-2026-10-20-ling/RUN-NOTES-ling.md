# Ling greenfield rerun — run notes (2026-10-20)

- **Config:** `QA_MODE=quick`, model `Ling-3.0-tiny-GGUF-Q8_0` @ `http://lemonade:13305/v1` (operator-selected), `L3SF_OPENAI_TIMEOUT_MS=1800000`, greenfield Phase A (operator chose full wipe: `.git`, src, tests, probes, package.json, old `.scratch/todo-app/` — AGENTS.md/`.opencode/docs` kept).
- **Engine fixes in force at start:** `main` @ `008a8ff` (frame pin `8f683be`, directive leak `008a8ff`), plus this sweep's `2859a12` (see below).
- **Pre-flight passed:** boot-check `ready` after wipe; deps pre-seeded untracked (`express@5.3.0`, `zod@4.6.7`) to skip the transient `ENOTFOUND` variable.

## Phase A

Wipe + `git init` + empty `init` commit. Tree after wipe: AGENTS.md, docs/agents, .opencode/opencode.json, package.json+lock (npm init for pre-seed), node_modules (untracked), empty public/, .scratch/todo-app/intent.md (bridge hand-authored). Stray `_probe2.mjs` from the previous sweep removed during wipe (residue was archived at `/tmp/qa-todo-app-residue-2026-10-19/` — not needed, fresh start).

## Phase B — via ADR-0028 bridge live

- Hand-authored `intent.md` (18 sections, express@v5 + zod@v4 as External Dependencies so context7 resolves real bindings).
- Policy: `L3SF_POLICY='{"webSearch":false}'` — web_search denied at the gate (no Brave key), context7 live (3 queries, real network).
- **Bug 05 found + fixed mid-phase:** `bin/l3sf-mcp.ts` exited on stdin EOF while `l3sf_refine` was mid-flight (live context7 HTTP), losing the response silently, exit 0. Direct `createMcpServer().handleLine()` worked, so the defect was transport wiring only. Routed upstream: `.scratch/mcp-eof-close-race/issues/01-await-inflight-bridge-responses.md`, branch `01-mcp-eof-close-race`, fix `ad14eb7` (pending-promise list + `Promise.allSettled` before exit), source-pin regression in `tests/mcp/server.test.ts`, two-axis review clean (one minor: unbounded `pending` growth, judged negligible for close-fires-once transports), merge `2859a12`.
- Post-fix, through the binary: `l3sf_refine` → `spec.md` `spec_version: 1.0.0`, `context7_queries: 3`, `web_searches: 0`, anchors=7. `l3sf_to_tickets` → 7 tickets `01`–`07`, `Status: needs-triage`, `**Source:**` set, `## Audit` present.
- **Records (not bugs):**
  1. The binary answers calls **concurrently** — a client that pipelines dependent calls (refine→to_tickets in one write) races; `l3sf_to_tickets` may check for spec.md before refine writes it and correctly return typed `SpecNotFound`. Ordering is the client's job (await each response). Correct engine behavior, not a defect.
  2. Wildcard note: first bridge run log `logs/phase-b-ling-bridge.log` shows the pre-fix silent-loss repro; second run `logs/phase-b-ling-bridge2.log` shows the fix working (id 2 answered; id 3's SpecNotFound is the record above, plus spec land verified after).

## Environment event — /tmp wipe (2026-10-20)

The host restarted mid-dispatch (server restart); `/tmp` was remounted empty, destroying the QA target (`/tmp/qa-todo-app`) and the in-flight dispatch 11. All repo-side state survived (four merges, dispatch logs, run notes, bug reports). The target was rebuilt from scratch: Phase A scaffold, `intent.md` restored from the persisted fixture `fixtures/todo-app-intent.md` (now kept in the repo so a wipe cannot lose it), deps pre-seeded (`express@5.3.0`, `zod@4.6.7`, `package.json` with `"type": "module"` — the dispatch-6 lesson), Phase B re-driven through the fixed bridge (refine → 7 tickets, clean audit). The corridor then restarts from T02 with all four upstream fixes in force and no contaminated audit history.

| T13 ready-for-ci → ready-for-review | ✅ | `logs/rerun3-t13.log` (CI inline, `evt-dispatch-0010`) |
| T18 ready-for-review → ready-for-verify | ✅ | `logs/rerun3-t18.log` (two-axis review, 13 steps, `evt-dispatch-0011`). The review agent noted no hashing tool is wired, so it marked `content_sha256` transparently instead of fabricating a hash — honest handling, but the envelope field has no tool behind it (follow-up candidate). |
| T20 ready-for-verify → awaiting-human-decision | ✅ | `logs/rerun3-t20-d.log`: with the hash sink removed (bug 12), verify passed — `T20 → awaiting-human-decision` (`evt-dispatch-0015`). |
| T26 → ready-to-merge | running | `logs/rerun3-t26.log` (answer-gate `ship`, sweep standing in as the human approver) |
| T28 → done | running | `logs/rerun3-t28.log` (merge dispatch) |

## Corridor ticket selection

Quick mode walks one ticket T02→T28. After the /tmp wipe the corridor restarted on ticket **03** (FR-1, the actionable CLI functional requirement), not 01: the bridge slicer emits one ticket per user story **and** per functional requirement, so ticket 01 (CLI user story) overlaps ticket 03 (FR-1). The triage agent judged 01 a duplicate of 03 and closed it via **T03 → `wontfix`** (a valid transition outside the quick corridor) — sound judgment on a slice artifact, and the engine's guards then refused the follow-up calls correctly (`TICKET_TERMINAL` on resume, `TICKET_NOT_AT_HUMAN_GATE` on answer-gate). Tickets 02, 04–07 remain `needs-triage` (only the corridor ticket is driven).

## Corridor live record (post-wipe, ticket 03)

| Transition | Status | Evidence |
|---|---|---|
| T02 needs-triage → ready-to-spec | ✅ | `logs/rerun3-t02.log` (ticket 03; ticket 01 went T03 → `wontfix` as a duplicate of 03) |
| T06 → spec-awaiting-human | ✅ | `logs/rerun3-t06.log` (ADR-0020 spec-probe fast-forward) |
| T08 → ready-to-implement | ✅ | `logs/rerun3-t08.log` (approve_refinement, spec 1.0.0 / AC 1.0.0) |
| T11 (a) | ❌ T12 | `logs/rerun3-t11-a.log` — false premise: "node_modules empty, npm install unavailable" (express 5.3.0 IS installed); claimed express needed at `src/server.ts:1` although this ticket is CLI-only (express belongs to ticket 04). Agent's own reason admits the stop was unnecessary. |
| T11 (b) | ❌ TOOL_LOOP_BUDGET_EXHAUSTED | `logs/rerun3-t11-b.log` — implement grounding crossed the **cumulative** write_todo bound of 4 → **bug 09**. |
| T11 (c) | ⚠️ work landed, envelope failed | `logs/rerun3-t11-c.log` — the agent WROTE the implementation (src/cli.ts, src/storage.ts, src/todos.ts, tests/cli.test.ts), debugged `.ts` import extensions and the type-only `TodoStore` import, and died at the 40-step ceiling mid-fix. Honest T12 envelope ("files were written but never verified green nor committed"). |
| T11 (d) | ⚠️ commit landed, envelope failed | `logs/rerun3-t11-d.log` — commit `a2d0545` LANDED (`commit_calls=1`), but the envelope failed schema validation after the corrective round → `ENVELOPE_PARSE_FAILED`; ticket stayed `ready-to-implement`. **Engine gap:** the refusal surfaces no raw model output, so the operator cannot see what failed the schema (the trace covers the tool phase only). |
| bug 10 | FIXED | `envelope-parse-failure-diagnostics/01`: fix `a627862`, merge `b1ff087` — the refusal now carries a bounded raw-output excerpt + schema issue paths (nested paths ranked first, frame noise demoted), the budget paths carry the same diagnostics, and the trace dump shows the full raw text. Two-axis review + verification pass drove the fold-ins (cause-chain unwrap, issue ranking, budget-path pins, trace-ordering documentation). |
| T11 (e) | ❌ ENVELOPE_PARSE_FAILED | reproduced twice; now diagnosable. |
| T11 (f) | ❌ ENVELOPE_PARSE_FAILED — diagnosed | `logs/rerun3-t11-f.log`: the refusal (with bug 10 live) named the ONE defect: `"scope_change_reason": ""` where the schema requires `null` on a commit-bearing T11. The envelope was otherwise complete (commit `3a9b053`, 10/10 tests green, 4 files changed). The prompt never stated the T11 pairing, and the ticket had accumulated 3 implementation commits (`a2d0545`, `019de7a`, `3a9b053`) because the one-commit rule read "per dispatch". |
| bug 11 | FIXED | `implement-t11-envelope-invariants/01`: fix `67531c2`, merge `80ea419` — pins `scope_change: false` + `scope_change_reason: null` on T11, rewords the one-commit rule to per ticket, adds the re-dispatch amend skip to the Per-call directive, and re-pins `scope_change_reason` in the corrective prompt. |
| T11 (g) | ✅ T11 → ready-for-ci | `logs/rerun3-t11-g.log`: 9 steps, `commit_calls=1`, commit `4ba7c0e feat(todo-app/03): implement FR-1 CLI subcommands (add/list/done/rm/clear)`, envelope accepted (`evt-dispatch-0009`). History note: the ticket carries FOUR implementation commits (`a2d0545`, `019de7a`, `3a9b053`, `4ba7c0e`) from the successive re-dispatches — the one-commit-per-ticket prompt fix (bug 11) prevents future accumulation but cannot rewrite this history. |
| T11 (e) | running | binding-refresh rationale (HEAD sha a2d0545, emit T11 with scope_change false / scope_change_reason null) |

| Transition | Status | Evidence |
|---|---|---|
| T02 needs-triage → ready-to-spec | ✅ live (Ling) | `logs/ling-t02-dispatch.log`: 8 tool-loop steps (read_file ×1, search_files ×1, read ×6, write_todo ×4), transition envelope `T02 → ready-to-spec`, `evt-dispatch-0001`, exit 0. Trace `L3SF_TRACE_TOOL_LOOP=1`. |
| T06 ready-to-spec → spec-awaiting-human | ✅ live (ADR-0020 fast-forward) | `logs/ling-t06-resume.log`: `T06 → spec-awaiting-human`, `evt-dispatch-0002`, exit 0. No refine dispatch — spec.md durable at iter 1 from the bridge → spec-probe fast-forward (same path as the 10-19 sweep's T06). |
| T08 spec-awaiting-human → ready-to-implement | ✅ live | `logs/ling-t08-answer.log`: `T08 → ready-to-implement`, `approve_refinement`, spec 1.0.0 / AC 1.0.0, exit 0. |
| T11 ready-to-implement → ready-for-ci | dispatch 11 running (after bug 08 fix) | dispatches 9-10: honest no-changes T12s with clean `evidence_refs: []` (bug 07 fix verified live) and correct blocker re-verification (bug 06 fix verified live) — but the loop ended at the grounding→implementation boundary (steps 17, 16), quoting the prompt's own "honest no-changes" rule as the exit. **Bug 08 FIXED**: the prompt's `scope_change` bullet now defines no-changes (goal already covered by code the plan did not call for / divergence-category blocker / out of scope) and links grounding to the Per-call continuation; fix `1d2d383`, merge `3346c3b` (`implement-envelope-emit-discipline/01`), gates 1703/1703, two-axis review clean after 3 fold-ins. T24 iterate ×6 + dispatch 11 running with 06+07+08 all in force. Sweeper residual (recorded, not fixed): transient (non-reproducible) blockers stay outside the no-changes definition per review finding — bounded worst case is a mis-routed T12. Earlier corridor history: dispatches 1-3 Ling verdict (sha fabrication / run_tests-as-mkdir spiral 40-step / truncation, all honest typed refusals); dispatch 4 confabulated `@injected/express`; dispatch 5 audit-contamination re-quote → bug 06; dispatch 6 legitimate T12 on pre-seed `"type": "commonjs"` (driver fixed provisioning to `"type": "module"`); dispatch 8 → bug 07 (fake `commit-abc1234` evidence injection by the Engine). |
