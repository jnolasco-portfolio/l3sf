# qa-e2e-dsf — Sweep Report (2026-10-16 rerun, completed 2026-10-17)

## Overview

| Item | Value |
|---|---|
| Target repo | `/tmp/qa-todo-app` (rebuilt post-reboot; `dsf boot-check` → `{"kind":"ready"}`) |
| DSF_HOME | `/home/jnolasco/code/jnolasco/dark-factory` |
| Model env | `DSF_MODEL=Ornith-1.5-35B-A3B-GGUF-Q4_K_M` `DSF_OPENAI_BASE_URL=http://lemonade:13305/v1` `DSF_OPENAI_API_KEY=sk-dummy` `DSF_OPENAI_TIMEOUT_MS=1800000` |
| Audit dir | `.scratch/qa-e2e-2026-10-16-full-rerun/` |
| Companion run | `.scratch/qa-e2e-2026-10-16-full/REPORT.md` (pre-reboot; preserved) |

## Incident note: 2026-10-17 reboot lost `/tmp/qa-todo-app`

The reboot erased the QA target mid-sweep (ticket 12 parked at
`ready-to-implement`, implementation committed as `64444cd`). Recovery:

1. Phase A rebuilt (git init + DSF-fork setup defaults) — boot-check `ready`.
2. Phase B rebuilt through the **ADR-0028 bridge** (`dsf_refine` →
   `dsf_to_tickets`): durable spec (`spec_version 1.0.0`, research stamp
   `context7=1 queries, web_search=0, anchors=3`) + 12 tickets at `needs-triage`.
3. Ticket 12 (FR-7) replayed through the live chain end-to-end; four new DSF
   defects (06–09) surfaced **because** of the replay, not despite it.
4. T07 double-trigger probes re-run (Phase D) — both pass.
5. All pre-reboot artifacts for Phases A–G (bugs 01–05, bridge probes under
   `probes/phase-g-*.json`, Phase G matrices) were captured before the reboot
   and survive in this directory and in the companion `-full` report.

## Transition coverage matrix

Legend: **R2** = driven live after the reboot (this session, real model);
**R1** = driven live pre-reboot (evidence in transcript + `-full` report);
**det.** = deterministic matrix `tests/qa-e2e/full-transition-matrix.test.ts`
(26/26 PASS, re-verified 2026-10-17 on the current tree — see Suite status).

| Transition | From → To | Status | Evidence / notes |
|---|---|---|---|
| T01 | needs-triage → needs-info | R1 + det. | pre-reboot; matrix pinned |
| T02 | needs-triage → ready-to-spec | **R2** | evt-dispatch-0001 `16:16:54Z` |
| T03 | needs-triage → wontfix | R1 + det. | pre-reboot; matrix pinned |
| T05 | needs-info → needs-triage | R1 + det. | pre-reboot legal recovery path; matrix pinned |
| T06 | ready-to-spec → spec-awaiting-human | **R2** | evt-dispatch-0002 `16:17:53Z`; spec written + body checklist re-rendered, research note evt `16:17:53.095Z` |
| T07 | ready-to-spec → needs-info | **R2 (both triggers)** | t07-probe 01 (source-absent: reason names missing `## Spec`/`## DSF Supplement`/`**Source:**`) + 02 (conversation-insufficient) — both → needs-info, complete audit |
| T08 | spec-awaiting-human → ready-to-implement | **R2** | evt-answer-gate-0001 `16:17:59Z` |
| T09 | spec-awaiting-human → ready-to-spec | R1 + det. | pre-reboot; matrix pinned |
| T10 | spec-awaiting-human → wontfix | R1 + det. | pre-reboot; command requires `--spec-version`/`--acceptance-criteria-version` (bug 03) |
| T11 | ready-to-implement → ready-for-ci | **R2 ×3** | 1st: accepted **without** commit (bug 06); 3rd: real commit `4dfc04e` |
| T12 | ready-to-implement → awaiting-human-decision | **R2** | evt T12 (pre-reset); honest escalation after create_commit failure (bug 06/08) |
| T13 | ready-for-ci → ready-for-review | **R2 ×2** | CI inline green both times |
| T14 | ready-for-ci → ready-to-implement | R1 + det. | pre-reboot; matrix pinned |
| T16 | ready-for-ci → awaiting-human-decision | R1 + det. | pre-reboot; matrix pinned |
| T17 | ready-for-review → ready-to-implement | **R2 ×3** | 2× driven by the stale-binding frame (bugs 06→07), 1× deliberate first-round review |
| T18 | ready-for-review → ready-for-verify | **R2** | evt-dispatch-0009 `18:08:01Z` — fired only after the audit's last T11 binding named a real commit (`4dfc04e`) |
| T19 | ready-for-review → awaiting-human-decision | R1 + det. | pre-reboot; matrix pinned |
| T20 | ready-for-verify → awaiting-human-decision (pass) | not drivable here | verify honestly returned `blocked` (scoped not_run AC-1..6) → T23; T20 covered det. See bug 09 |
| T21 | ready-for-verify → ready-to-implement | R1 + det. | pre-reboot; matrix pinned |
| T23 | ready-for-verify → awaiting-human-decision | **R2** | evt T23 `18:23:28Z`; verification cites commit pin `4dfc04e`, criteria not_run reasons per AC |
| T24 | awaiting-human-decision → ready-to-implement | R1 + det. | pre-reboot (iterate) |
| T25 | awaiting-human-decision → ready-to-spec | R1 + det. | first-run matrix (scope change lane); deferred lane here |
| T26 | awaiting-human-decision → ready-to-merge | **R2** | ship with rationale naming the accepted scoped not_run set |
| T27 | awaiting-human-decision → wontfix | R1 + det. | pre-reboot |
| T28 | ready-to-merge → done | **R2 FAILED (bug 09)** | merge dispatch refuses: verification artifact reads only T20 events; ticket parked at `ready-to-merge`; det. row green |
| T29 | ready-to-merge → awaiting-human-decision | R1 + det. | pre-reboot merge-conflict lane; refusal at T28 recorded as a rejection event (not T29 — different semantics) |

**Not drivable by live sweep** (no Phase-1 role proposes `blocked`): T04, T15,
T22, T30, T31, T32 — legal in the engine (`ac63f71`), covered deterministically.

**Live-driven count this session (R2):** T02, T06, T07×2, T08, T11×3, T12,
T13×2, T17×3, T18, T23, T26 = 15 live transitions on a real model, plus the
T28 refusal that exposed bug 09.

## Off-engine bridge (Phase G, ADR-0028)

G1–G8 **all PASS** — captured pre-reboot in
`probes/phase-g-out.json`, `probes/phase-g-seq.json`, `probes/g3d.json`,
`probes/mcp-seq.mjs` (sequential stdio driver), `probes/phase-g-scratch/`.
Phase G is independent of the target-repo state; the reboot did not invalidate
it. Re-run post-reboot through the bridge: `tools/list` partition invariant
held, `dsf_refine` + `dsf_to_tickets` drove the rebuilt Phase B (G2/G4 happy
paths effectively re-exercised live during recovery).

## Verb sweep (Phase F, post-reboot)

| Verb | Result |
|---|---|
| `boot-check` | `{"kind":"ready"}` |
| `status --feature=todo-app` | OK (all 12 tickets + their states) |
| `tickets --feature=todo-app` | OK |
| `ticket 12 --feature todo-app` | OK (full body) |
| `audit 12 --feature todo-app` | OK (line-delimited JSON) |
| `pending --approvals` | OK (surfaces ticket 12 ready-to-merge) |
| `pending --questions` | OK |
| `dsf-mcp` bridge transport | G1–G8 pass (see above) |

Quirk: `dsf status --feature todo-app` (space-separated) mis-parses `todo-app`
as the ticket positional (TICKET_NOT_FOUND); the `--feature=` form works.
Arg-parser inconsistency only; filed as observation, not a bug report.

## Context7 grounding verification (operator-requested probe)

Full evidence in `probes/phase-implement-context7.md`. Summary:

- **Refine/research (ADR-0017):** spec carries the provenance stamp
  `context7=1 queries, web_search=0 queries, anchors=3` and the re-render
  note; one live context7 query ran.
- **Implement:** consumes the grounding precondition read-only. The spec
  declares zero external packages (Node built-ins), so both implement
  envelopes recorded exactly the intended posture — *"spec External
  Dependencies is empty (Node built-ins only), no external packages to pin"* —
  with no invented pins and no skipped checks. **PASS, as intended.**

## Bugs (this sweep's track)

| # | Defect | Severity | Status |
|---|---|---|---|
| 01 | T06 render drops lift provenance from body | Med | fixed pre-reboot (`lib/ticket-file.ts`); upstream ticket landed |
| 02 | research preamble re-render not idempotent | Med | fixed pre-reboot; upstream ticket landed |
| 03 | skill T10 command missing version flags | Low | fixed in `qa-e2e-dsf/SKILL.md` |
| 04 | implement self-refuses as off-engine when `skill_run` absent | High | fixed: prompt carve-out (`prompts/dsf-implement.md`) |
| 05 | budget exhaustion misreported (`ToolLoopBudgetExhaustedError`) | High | fixed: `typed-tool-loop.ts` step/commit accounting |
| 06 | T11 accepted with zero `create_commit` calls (fabricated/parent SHA passes shape check, no newness check) | High | fixed `d1927b4` (fix pass below) |
| 07 | review pins `reviewed_commit_sha` to the T11 envelope binding; a stale binding steers the review at a dead commit | High | fixed `c41849c` (fix pass below) |
| 08 | re-dispatched implement runs `git reset` to satisfy a stale review frame (branch rewind, orphaned commits) | Critical | fixed `e3db1dd` (fix pass below) |
| 09 | T23 → ship (T26) route cannot merge: verification evidence resolves only from T20 events | High | fixed `90d8733` (fix pass below) |
| 10 | DISPATCH_REJECTED message promises "re-dispatching with corrective prompt" that never happens | Low | fixed `f22e3c8` (fix pass below) |

Upstream routing for 06–10: bug reports + upstream `/to-spec`/`/to-tickets`/
`/implement` tickets in `.scratch/qa-e2e-2026-10-16-full-rerun/issues/`
(pending — this report's author notes them as the next action).

## Suite status (2026-10-17, post-fix working tree)

- Deterministic slice (transition matrix + typed-tool-loop + provider +
  implement + dispatch seams): **48/48 PASS** (`npx tsx --test`, includes the
  26-row T01–T29 matrix at ~25.6 s).
- Full suite: **1660/1660 PASS**, 0 fail, ~50 s (`npm test`, 2026-10-17).

## Comparison vs benchmark (`.scratch/dsf-e2e-audit-2026-09-19/issues/`)

- Previous-audit commits remain surfaced here: 27-bug benchmark categories
  (boot/stdout, transition wiring) are all closed in `-full`.
- New this run: 06–10 — all live-chain process-integrity defects discovered by
  the ticket-12 replay and the T07 probes. None overlap the 2026-09-19 set;
  all are regressions-or-gaps in the T11→T18→T23→T28 human-approval corridor
  that earlier deterministic coverage could not see (envelope trust, git
  hygiene, artifact resolution).

## Deviations

1. **Bridge-authored Phase B** (chain skills refuse the auto-chain off-engine
   per ADR-0028; recorded in both runs).
2. **Post-reboot rebuild** — Phase A/B re-run; ticket identities for T01/T03/
   T05/T09/T10/T14/T16/T19/T21/T24/T27/T29 rest on R1 + deterministic coverage;
   R2 live evidence concentrates on the T11→T28 corridor.
3. **Orchestrator recovery commits** (`3791eaa`/`1c7d9b3`) exist to un-bug the
   first implement's missing commit; they were stranded by bug 08's `git reset`
   and restored from reflog. Content retained is byte-identical (diff-verified).
4. **T20 not live** — verify's honest `blocked` (scoped not_run criteria) can
   only route T23; T20 stays deterministic-only (bug 09).
5. `DSF_OPENAI_TIMEOUT_MS=1800000` was set per the network-resilience fix; no
   Lemonade disconnects/timeouts recurred during R2, so the retry path was not
   exercised live this session (unit-covered by `lib/ai/provider.test.ts`).

## Fix pass (2026-10-17, bugs 06–10 via the upstream toolchain)

Bugs 06–10 were authored as five upstream-shape tickets
(`issues/06-…10-*.md`, `Status: ready-for-agent`) and implemented test-first
below. Two follow-up hardening tickets (11, 12) landed the same session,
then ticket 13 closed the O2 follow-up (worktree-mode guard capture).
Suite after the pass: **1681/1681 PASS**, 0 fail (`npm test`; the manifest
now includes the rerun verb test files that had been running standalone).
Suite after ticket 13: **1685/1685 PASS**, 0 fail.

| Bug | Fix | Commit | Closed by |
| --- | --- | --- | --- |
| 06 | T11 refused unless `commit_sha` exists and descends from the spawn-time HEAD; replay cassettes + worktree routing skipped (the worktree skip is closed by ticket 13 below) | `d1927b4` | `tests/engine/verbs/dispatch-t11-newness.test.ts` (4) |
| 07 | Review dispatch refused pre-agent when the last T11 `[commit: …]` binding is stale vs current HEAD; refusal names both SHAs | `c41849c` | `tests/engine/verbs/dispatch-review-stale.test.ts` (3) |
| 08 | `run_tests` allowlists caller-supplied commands to test runners; non-runners (e.g. `git reset`) throw `ToolCommandRefusedError` before execution | `e3db1dd` | `tests/engine/seams/tools.test.ts` (+1) |
| 09 | `verificationPassFromAudit` falls back to a T23 event's evidence when a T26 human approval follows it; merge route `verify→T23→ship→T28` terminates | `90d8733` | `tests/merge-analysis.test.ts` (+3), `tests/merge-transitions.test.ts` smoke (+1) |
| 10 | Budget-exhausted corrective rejections print `decision.reason` ("corrective budget exhausted; …"), and both conversion sites rewrite the persisted audit event's text | `f22e3c8` | `tests/engine/verbs/dispatch-corrective.test.ts` (2) |

Guard scope notes: since ticket 13 the **newness** guard (06) skips only the
replay seams `REPLAY_SCRIPT` / `DSF_REPLAY_ENVELOPE`, where a real agent turn
has no commit window (recorded as a guard-skip note per ticket 11), and the
**staleness** guard (07) has no skip causes: since ticket 12 it is enforced
live *and* under replay, and since ticket 13 it is enforced under worktree
routing as well (both guards evaluate against the worker tree's HEAD via
`Workspace.workingHeadSha()`).

Follow-up hardening tickets (same session, upstream shape, test-first):

| Ticket | Fix | Commit | Closed by |
| --- | --- | --- | --- |
| 11 | Guard skips are recorded: a `guard-skip` note event (guard id + cause) lands in the ticket audit whenever the T11-newness or staleness guard is bypassed for replay/worktree runs; rerun verb test files added to the `npm test` manifest | `d64ecae` | `dispatch-t11-newness`/`-review-stale` (+5), replay + smoke walk assertions hardened |
| 12 | The review-commit **staleness** guard is now live under replay cassettes (it needs no agent turn — only the newness guard keeps the replay skip); the transition-matrix fixture binds its audit SHAs and envelope pins to the target repo's real HEAD instead of the canned `abc1234` | `1390ab3` | `dispatch-review-stale` (+3 net, replay refusal now covered), matrix T01–T29 all green with the guard enforced |
| 13 | Both T11 guards evaluate against the tree the worker commits in: `Workspace.workingHeadSha()` (LocalWorkspace → dispatch cwd HEAD; WorktreeWorkspace → `<DSF_HOME>/.worktrees/<feature>/<NN>/` HEAD via the idempotent `buildDispatchWorkspace` factory, opened pre-agent); worktree routing no longer skips either guard (bug 06's fabricated/pinned-SHA class closed in that configuration); the newness guard's only remaining skip is replay, the staleness guard skips never. `dispatchUnderLock` threads a `dsfHomeOverride` test seam | (this pass) | `workspace.test.ts` (+2 seam tests), `dispatch-t11-newness` (worktree apply + refusal) and `dispatch-review-stale` (worktree stale refusal + fresh apply) rewritten from skip-assertions to guard-live assertions; suite 1685/1685 |

**Chain closure.** ticket-12 #12 (FR-7) — parked at `ready-to-merge` on bug 09
— resumed after the fix: `dsf dispatch --feature=todo-app 12` fired **T28
live** (`ready-to-merge → done`, `evt-dispatch-0013`), merge_record resolving
the human-approved T23 route with `approved_commit 4dfc04e`. Every T02→T28
step of ticket 12 is now live-driven; the corridor that produced bugs 06–10
is verified end-to-end post-fix.
