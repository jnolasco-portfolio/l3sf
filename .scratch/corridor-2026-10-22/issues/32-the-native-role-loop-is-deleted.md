# The native role loop is deleted and the carrier becomes the only path

**Status:** done

**Source:** ADR-0030 (`docs/adr/0030-opencode-agent-runtime-for-role-loops.md`), the Retires list; `.scratch/corridor-2026-10-22/REPORT.md` runs 7–12

**Blocked by:** None (every role cut over in `/25`, `/28`–`/31`)

**What to build:** Delete the hand-built role loop and the guard stack, make `L3SF_HARNESS` stop selecting a carrier, and route every LLM role through `runOpencodeDispatch` unconditionally.

**Why.** The ADR's precondition — every role with a model loop cut over — is met. Two harnesses is a migration state, not a destination, and the native path is now only reachable by setting an env var that no corridor run uses.

**Acceptance criteria:**

1. `runOpencodeDispatch` is the only path for triage, refine, implement, review, verify and research. `opencodeCarrierEnabled()` is gone; `L3SF_HARNESS` no longer selects anything.
2. The deleted modules are absent: `typed-tool-loop.ts`, `tool-loop-guards.ts`, `context-compaction.ts`, `context-accounting.ts`, `tool-failures.ts`, `transient-retry.ts`, the six LLM subgraphs, and the unused `langgraph/agents/` `ToolLoopAgent` wrappers.
3. The replay cassette survives the flip: with `L3SF_REPLAY_ENVELOPE` or `REPLAY_SCRIPT` set, the carrier returns the next dispatchable envelope without spawning opencode, and the `REPLAY_SCRIPT` cursor still advances once per dispatch.
4. The anti-thrash semantics are dropped, not ported (ADR risk 1). Evidence: on the four kept carrier runs the bridge-granularity maxima were identical consecutive calls 2 (native limit 3), action-tool storm 5 (limit 8), consecutive failed action calls 0 (limit 3), write-todo run 5 (limit 8). No native guard would have fired, and refine's three-identical-reads run came within one of the repeated-call limit, so porting the thresholds to the bridge would abort legitimate work. opencode's `steps` ceiling stays as the loop bound.
5. L3SF's compaction policy is dropped without replacement (ADR risk 4). Evidence: zero compaction events across the four kept carrier runs, peak context 83,162 of 131,072 tokens on implement. A test pins that the carrier writes no compaction override, so a future default change is visible rather than silent.
6. `ci`'s `explain` node is removed: it reads a model the dispatch primitive never passes it, so it has never run in production. `merge` and `planner` are untouched — they call no role loop.
7. The trace flag `L3SF_TRACE_TOOL_LOOP` and the env override `L3SF_CONTEXT_BUDGET_CHARS` are gone. The carrier keeps its own per-step tally behind `L3SF_TRACE_CARRIER`.
8. Gates green: `npx tsc --noEmit` zero errors; `npm test` zero failures. Every test file removed from the tree is removed from the `test` script in `package.json`.

**Out of scope:** the carrier's first tool call failing with `Unknown tool 'l3sf.<name>'` in every dispatch (measured 4/4 runs, self-heals in one step, needs its own ticket); the T11 commit guards; the state machine.

## Decision record

Two ADR risks were settled with measurement, not judgement:

- **Risk 1 (guard semantics).** Dropped. The bridge *can* see every call, but the thresholds the corpus justifies are the ones that never fired, and the one that nearly fired (refine, three identical reads) would have refused a passing run.
- **Risk 4 (compaction).** Dropped without a replacement policy. The corridor never crossed the harness's compaction threshold, so L3SF's 24k-char elaboration has no measured job left; the gap is recorded rather than papered over.

## Outcome

The switch is gone. `runOpencodeDispatch` is the only path for triage, refine (with research nested
inside it), implement, review and verify; planner, merge and ci keep their LangGraph subgraphs and
call no model loop. Deleted: `typed-tool-loop.ts`, `tool-loop-guards.ts`, `context-compaction.ts`,
`context-accounting.ts`, `tool-failures.ts`, `transient-retry.ts`, the six LLM subgraphs, the six
unused `langgraph/agents/` wrappers, and the 13 test files that hosted them. The diff is -31 files.

Two ADR risks were settled with measurement:

- **Risk 1 (guards).** Dropped, not ported. Opening the four kept carrier runs at bridge granularity
  gives maxima of 2 identical consecutive calls (native limit 3), 5 action-tool storm (limit 8),
  0 consecutive failed action calls (limit 3), 5 write-todo run (limit 8). No native guard would
  have fired on any of them, and refine's three-identical-reads run came within one of the repeat
  limit, so porting the thresholds would refuse a legitimate run. opencode's `steps` ceiling binds
  every loop (40–60 per role).
- **Risk 4 (compaction).** Dropped with no replacement config. Zero compaction events across the
  four kept carrier runs; peak context 83,162 of 131,072 tokens on implement. A carrier test pins
  that L3SF writes no `compaction` block, so a future harness default change is visible.

**The flip needed one thing the ticket did not anticipate.** `opencodeCarrierEnabled()` was consulted
before `resolveReplayModel()` in all five role branches, and ~17 test files drive dispatch through
`L3SF_REPLAY_ENVELOPE` / `REPLAY_SCRIPT`. With the carrier unconditional, those files would have
spawned a live model (measured: the full-transition matrix hung past 300 s). The carrier now
short-circuits on a cassette, advances the `REPLAY_SCRIPT` cursor once per dispatch, and refuses
`SPAWN_FAILED` when the script is exhausted instead of falling through to a real spawn. Three
carrier tests pin it.

**Other tests the deletion forced.** Tests whose only host was the in-process loop were retargeted at
the seam that still owns the behaviour (pinned checkout → `seams/workspace/pinned.test.ts` plus a
dispatch-level teardown test; `append_audit`'s write → the bridge's role-scope test; `bindRoleTools`
→ called directly). `checkpointer.test.ts` now hosts its graphs in-test; `ci`'s `explain` node is
gone (it read a model the dispatch never passed it).

**Residue the deletion left in the prompts.** Five role files still carried a `## Corrective prompt
(phase-2 parse failure)` section — the retry text `runTypedToolLoop` re-emitted when the parse phase
failed. Nothing read `sections.corrective` after the deletion, and no role could reach that phase
again. The five sections are deleted; the parser still recognises the heading so a stale file cannot
fold the block into the system slot. `tests/agent-frontmatter-audit.test.ts` needed its
`## Per-call directive` extractor to accept EOF, since that section is now the last one in
`l3sf-implement.md`.

Gates: `npx tsc --noEmit` clean; `npm test` green.

**Corridor re-run, carrier only, no `L3SF_HARNESS`** (`Ornith-1.5-35B-A3B-GGUF-Q4_K_M` via
`Lemonade (hserver)`, target rebuilt from `.scratch/qa-corridor-2026-10-22/rebuild-target.sh`). One
ticket driven from `needs-triage` to `done`:

| Transition | Verdict | Steps | Fresh in | Out | Cache reads | Wall |
|---|---|---|---|---|---|---|
| T02 triage | `needs-triage` → `ready-to-spec` | 10 | 13,700 | 7,868 | 108,049 | 127.1 s |
| T06 refine (+ nested research) | `ready-to-spec` → `spec-awaiting-human` | 17 | 27,266 | 20,950 | 292,907 | 471.6 s |
| T08 | human approval of spec v1 / AC v1 | — | — | — | — | — |
| T11 implement | `ready-to-implement` → `ready-for-ci` | 58 | 49,030 | 59,323 | 3,390,206 | 1167.1 s |
| T13 ci | `ready-for-ci` → `ready-for-review` | deterministic | — | — | — | — |
| T18 review | `ready-for-review` → `ready-for-verify` | 18 | 31,214 | 14,905 | 402,577 | 259.7 s |
| T20 verify | `ready-for-verify` → `awaiting-human-decision` | 20 | 25,016 | 24,316 | 472,515 | 377.9 s |
| T26 | human approval to merge | — | — | — | — | — |
| T28 merge | `ready-to-merge` → `done` | deterministic | — | — | — | — |

Every acceptance criterion passed on the first pass: review approved commit `9bc65b7` on both axes,
CI ran 2/2 steps green, verification reported AC-1…AC-7 passed with `tsc --noEmit` clean and
`node --test` 5/5. The nested research dispatch ran inside refine's `skill_run` and its constraints
landed inline in the spec.

**Completion:** the only unproven claim left in the ADR is risk 2's inverse — the envelope arriving
first time. It did, on all five carrier roles, with zero schema rejections.

**Still open, out of scope:** the first tool call of every carrier run fails with
`Unknown tool 'l3sf.<name>'` and self-heals on the next step (4/4 runs before this slice, 2/2 after).
It needs its own ticket; it is not a consequence of the deletion.
