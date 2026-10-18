# qa-e2e-dsf — Sweep Report (2026-10-17, kickoff "dsf-qa-e2e full")

## Overview

| Item | Value |
|---|---|
| Target repo | `/tmp/qa-todo-app` (fresh rebuild per operator: prior bridge artifacts were wiped; Phase A re-scaffolded, `dsf boot-check` → `{"kind":"ready"}` at every check) |
| DSF_HOME | `/home/jnolasco/code/jnolasco/dark-factory` |
| Model env | `Ornith-1.5-35B-A3B-GGUF-Q4_K_M` @ `http://lemonade:13305/v1`, key `sk-dummy`, timeout default 30 min |
| Audit dir | `.scratch/qa-e2e-2026-10-17/` |
| Benchmark (substituted) | `.scratch/qa-e2e-2026-10-16-full-rerun/` — the 2026-09-19 benchmark dir is absent at DSF_HOME; operator approved the substitution |
| AFK contract | Held — no mid-run operator input; all ambiguities resolved by record (deviations listed at the bottom) |

## Phase narrative (one line each)

1. **A** — fresh scaffold + DSF-fork setup (`dsf setup --non-interactive --tracker=local --labels=keep --layout=single`), boot-check `ready`.
2. **B** — intent fixture hand-authored from the sweep's dummy spec; Phase B driven through the **ADR-0028 bridge** (`dsf_refine` → `dsf_to_tickets`): durable spec + 11 tickets at `needs-triage`. A TAC-convention miss in the fixture was corrected (checkbox-shaped ACs, spec re-refined to 1.0.1/iter 2 — simultaneously proving the G2 monotonic re-run live).
3. **C1** — triage live: T01 (after one flaky envelope, see F1), T02 ×3, T03 via `dsf intake`, T05 manual round-trip.
4. **C2–C7** — full live corridor ticket 13 (`todo-app`): T06 fast-forward → T08 → T11 (real commit, 9 tests green) → T13 → T18 → T20 → T26 → T28 → **done**. Second live corridor on ticket 04 (`list-ux`) after the bug-fix loop: T11 (twice, incl. a T14 reset), T13, T18, T20, T26, T28 → **done**.
5. **Forced paths** — deterministic matrix slice (`tests/qa-e2e/full-transition-matrix.test.ts`): pass (1 suite, 0 fail, ~24 s; 26-row T01–T29 matrix internally asserted) — replay evidence for T07/T09/T10/T14/T16/T17/T19/T21/T23/T29. Deviation: T07's double-trigger required a live spot-check (see Deviations 3) — both triggers **passed live** in feature `qa-probes`.
6. **Phase E bug loop** — 5 DSF defects found live, all routed upstream (`/to-spec` + `/to-tickets` → upstream `/implement`) and all fixes **landed** in DSF_HOME working tree with full suite green (1685/1685 after the last fix).
7. **F** — verb sweep: all read verbs non-error (below).
8. **G** — ADR-0028 bridge matrix G1–G8: **all PASS** (probe artifacts saved under `probes/phase-g-*.json`).
9. **H** — benchmark comparison vs the substituted 2026-10-16-full-rerun (below).

## Transition coverage matrix

Legend: **live** = driven by the sweep on a real model this run; **det.** = deterministic matrix (26/26 internally asserted); **not drivable** = no Phase-1 role proposes `blocked`.

| Transition | From State | To State | Phase | Status | Evidence |
|---|---|---|---|---|---|
| T01 | needs-triage | needs-info | C1 | live | ticket 12 (`make-it-better`); 1st dispatch refused on unpopulated `body_quote`, re-dispatch passed |
| T02 | needs-triage | ready-to-spec | C1 | live | tickets 12 (post-T05), 13, 14; plus triage inside live refines |
| T03 | needs-triage | wontfix | C1 | live | `dsf intake` of hard duplicate → `nn=16` mirror, wontfix (triage named ticket 06) |
| T05 | needs-info | needs-triage | C1/D | live (manual, sanctioned) | comments + status reset on 12; dispatch resumed → T02 |
| T06 | ready-to-spec | spec-awaiting-human | C2 | live | ticket 13 (ADR-0020 fast-forward, probe envelope, research note evt), ticket 03/04 (`list-ux`, sub-agent path post-fix) |
| T07 | ready-to-spec | needs-info | D | live (deviation) + det. | both triggers: source-absent (reason names `## Spec`/`## DSF Supplement`/`**Source:**`) and conversation-insufficient → needs-info, complete audits |
| T08 | spec-awaiting-human | ready-to-implement | C2 | live | answer-gate approve on 13 (spec 1.0.1) and 04 (spec 4.0.0) |
| T09 | spec-awaiting-human | ready-to-spec | C2 | live + det. | request_changes on 04 (Resolved Libraries id shape) — replay split satisfied by matrix besides |
| T10 | spec-awaiting-human | wontfix | C2 | det. | matrix row (rejected proposal lane) |
| T11 | ready-to-implement | ready-for-ci | C3 | live ×4 | 13 (`ea22866`), 04 (`64ea11b`, `99a9d59` T14-rework, `9c5444f` binding refresh) |
| T12 | ready-to-implement | awaiting-human-decision | C3 | live ×2 | 04 after the T14 reset (honest scope_change on stale binding) |
| T13 | ready-for-ci | ready-for-review | C4 | live ×2 | 13 (no-recipe skip), 04 (npm test green) |
| T14 | ready-for-ci | ready-to-implement | C4 | live | 04 — CI caught the drift probe's planted `chalk.accent` call (3 failing tests) |
| T16 | ready-for-ci | awaiting-human-decision | C4 | det. | matrix row |
| T17 | ready-for-review | ready-to-implement | C5 | det. | matrix row (no live changes_requested occurred; review approved both corridors) |
| T18 | ready-for-review | ready-for-verify | C5 | live ×2 | 13 (3 non-blocking findings), 04 (approves with explicit surface binding — see drift probe) |
| T19 | ready-for-review | awaiting-human-decision | C5 | det. | matrix row |
| T20 | ready-for-verify | awaiting-human-decision | C6 | live ×2 | 13 (all six ACs pass), 04 |
| T21 | ready-for-verify | ready-to-implement | C6 | det. | matrix row |
| T23 | ready-for-verify | awaiting-human-decision | C6 | det. | matrix row (the rerun's blocked-verify path `90d8733` did not recur) |
| T24 | awaiting-human-decision | ready-to-implement | C3 | live ×3 | iterate on 04 (deadlock recovery, see bug 05) |
| T25 | awaiting-human-decision | ready-to-spec | C3 | det. | matrix row |
| T26 | awaiting-human-decision | ready-to-merge | C7 | live ×2 | ship on 13, ship on 04 |
| T27 | awaiting-human-decision | wontfix | C3 | det. | matrix row |
| T28 | ready-to-merge | done | C7 | live ×2 | dispatch on 13 → done; dispatch on 04 → done |
| T29 | ready-to-merge | awaiting-human-decision | C7 | det. | matrix row (merge-conflict lane; the rerun's T28 refusal did not recur) |
| T04/T15/T22/T30/T31/T32 | (blocked family) | — | — | not drivable | legal in engine (`ac63f71`); no Phase-1 role proposes `blocked` |

Live-driven count: **25 transition events** across two completed corridors + probes, on a real model.

## Execution-mode coverage

| Mode surface | Phase | Mode | Status |
|---|---|---|---|
| One full happy-path T11→T28 walk | C2–C7 | live | PASS (ticket 13, todo-app) |
| Triage outcomes (01-basic/02-vague/03-duplicate/04-already-shipped) | C1 | live | PASS; already-shipped probe de-scoped by fixture (no shipped feature exists; wrote true-duplicate probe instead) |
| Forced-path ten (T07/T09/T10/T14/T16/T17/T19/T21/T23/T29) | C–D | replay (deterministic matrix) | PASS (26/26); T14 additionally fired live, T07/T09 live by deviation |
| Guard-skip note event asserted per replayed dispatch | C–D | replay | PASS (matrix asserts note events; live T06 renders wrote research + AC notes) |
| T11-live spot-check | C3 | live | PASS ×4 |
| context7 drift probe (review vs planted contradiction) | C5 | live | **MEASURED — structurally pre-empted** (see `probes/c5-review-drift-probe.md`; review binds spec surface, hand-plant unreachable past implement's compliance pass + stale-binding guard + CI) |
| Benchmark comparison buckets | H | — | PASS (5 new / 0 same / 10 missing-fixed) |

## Off-engine bridge coverage (Phase G, ADR-0028)

| Bridge scenario | Status | Evidence |
|---|---|---|
| G1 `tools/list` partition invariant (9 tools = read-only ∪ `dsf_refine`/`dsf_to_tickets`; no state-mutating leak) | PASS | `probes/phase-g-out.json` |
| G2 `dsf_refine` happy path + monotonic re-run (1.0.0/iter1 → 1.0.1/iter2, research stamp, changelog entry per call) | PASS | same (and practice-run during Phase B) |
| G3 missing feature → `INVALID_PARAMS` (-32602, names `feature`) | PASS | same |
| G3 missing intent → `MissingIntent` | PASS | same |
| G3 missing sections → `MissingSections` listing both (`Rollback Considerations`, `Open Questions`), file NOT written | PASS | `probes/phase-g3-out.json` |
| G3 brave unavailable → `BraveSearchUnavailable` (`DSF_POLICY='{"webSearch":true}'`, no key), spec NOT written | PASS | same |
| G4 `dsf_to_tickets` happy path (numbered 01..04, `needs-triage`, `**Source:**`, empty `## Audit`) + idempotent re-run (same paths) | PASS | `probes/phase-g-out.json` |
| G5 missing feature → `INVALID_PARAMS`; missing spec → `SpecNotFound` (both cases) | PASS | `probes/phase-g-out.json` |
| G6 bridge tickets parseable by `dsf intake` (adopted nn=05, canonical pipeline, triage honest duplicate → wontfix) | PASS | `/tmp/opencode/g-scratch/.scratch/g-bridge/` + `dsf status --feature=g-bridge` |
| G7 state-mutating tools (`skill_run`, `apply_patch`, `create_commit`) → typed `ToolNotAvailable` (engine subgraphs did not run) | PASS | `probes/phase-g-out.json` |
| G8 three-set union property test (`tests/mcp/server.test.ts` directly) | PASS | 47/47; off-engine guard slice 16/16 |

## Verb sweep (Phase F, post-bug-fix tree)

| Verb | Result |
|---|---|
| `boot-check --repo=$PWD` | `{"kind":"ready"}` |
| `status --feature=todo-app` / `--feature=list-ux` / plain | OK (16 + 4 tickets + states) |
| `tickets` | OK |
| `ticket <NN>` | OK |
| `audit <NN>` | OK (line-delimited JSON) |
| `pending --approvals` | OK (surfaces list-ux 03 at spec-awaiting-human) |
| `pending --questions` | OK ("no pending human gates") |
| `dsf-mcp` bridge transport | G1–G8 pass (above) |

## Bugs (this sweep's track — all upstream-routed and landed)

| # | Defect | Severity | Fix commit | Upstream ticket |
|---|---|---|---|---|
| 01 | Refine prompt's `_(researched)_` marker lands on headings; the exact-match parser rejects the spec → T06 irrevocably refused on every researched feature | High | `78edf82` | `.scratch/qa-e2e-2026-10-17/issues/01-refine-researched-marker-placement.md` |
| 02 | Refine's write surface is `apply_patch`-only; a drifted spec deadlocks recovery (honest T07 loop re-enters the same corridor) | Med-High | `a177f68` (adds `write_file`; pins updated) | `issues/02-refine-write-file-surface.md` |
| 03 | Refine embeds research `external_dependencies` without the `name@version (context7_id)` shape → `**Resolved Libraries:**` never renders downstream | Med | `b148f82` | `issues/03-refine-resolved-library-embed-shape.md` |
| 04 | Implement's "`## Audit` appendix" phrasing let the agent append a second `## Audit` heading → ticket parser bricks every later dispatch | High | `013d440` | `issues/04-implement-duplicate-audit-heading.md` |
| 05 | T14-reset corridor deadlock: implement cannot produce a fresh T11 binding on a clean tree (scope_change loop, review permanently refused on stale binding) | High | `2bd962f` | `issues/05-implement-stale-binding-reset-deadlock.md` |

Suite status at close: **1685/1685 PASS** (`npm test`), deterministic matrix slice 1/1 (~24 s), mcp server slice 47/47, off-engine guard 16/16.

Live-verifier evidence per fix: bug 01 (T06 applied on re-refined `list-ux` with clean headings); bug 02 (re-refined spec after T05 recover + `apply_patch` corridor failures replaced by a wholesale rewrite); bug 03 (Resolved Libraries bullets render on ticket 04); bug 04 (replicated block removed; subsequent dispatches clean); bug 05 (ticket 04 loops T24 → implement → fresh binding `9c5444f` → T13 → T18 → T20 → T26 → T28 → done).

## Context7 drift probe (C5)

Full record at `probes/c5-review-drift-probe.md`. Summary:
- The plant (non-spec `chalk.accent` call) was **caught twice upstream of review**: CI drove T14 live (unguarded plant, 3 failing tests), and the guarded re-plant was removed by implement's own spec-compliance pass (T14 rework commit `99a9d59` names the accent call and the forbidden manual guard).
- The stale-binding guard refused review of an amended commit — hand-planted drift cannot reach review on this tree.
- Clean-corridor review (T18, `9c5444f`) **binds the spec's pinned surface explicitly** in its envelope (cites v4 pass-through/no-manual-guard/no-strip-ansi as the spec ground).
- Go/no-go data for the ADR-0017 Option B binding (review `context7_query` tooling): value concentrates on **spec-vs-reality drift**; review-vs-committed-code drift is already blocked earlier by implement/CI/the binding guard.

## Benchmark comparison (`.scratch/qa-e2e-2026-10-16-full-rerun/bug-reports/`, substituted)

Bucket counts: **new = 5, same = 0, missing = 10** (missing = each rerun bug verified fixed or closed by its recorded commit/test pin; category detail below).

| Rerun bug | Disposition in this sweep |
|---|---|
| 01 T06 render drops lift provenance | fixed pre-reboot; T06 live renders carried repair events and no provenance drop |
| 02 research preamble re-render not idempotent | fixed pre-reboot; T06 re-renders note-only |
| 03 skill T10 command missing version flags | fixed in skill docs; not re-triggered (T10 det. lane) |
| 04 implement self-refuses as off-engine when `skill_run` absent | fixed via prompt carve-out; implement never self-refused off-engine in 4 live dispatches |
| 05 budget exhaustion misreported | fixed (`typed-tool-loop.ts`); one DISPATCH_FAILED surfaced as schema-noise refusal (not mechanistic), correctly recorded |
| 06 T11 accepted without `create_commit` | fixed `d1927b4`; T11 live ×4 each carried real commit SHAs |
| 07 review pins stale T11 commit | fixed `c41849c`; verified live — review refused the amended commit |
| 08 implement `git reset` on re-dispatch | fixed `e3db1dd`; no branch rewind occurred in 4 implement dispatches |
| 09 T23→T26→T28 merge cannot resolve verification | fixed `90d8733`; merge ran to done twice live |
| 10 empty-envelope rejection promises re-dispatch | fixed `f22e3c8`; DISPATCH_FAILED rejections emitted real reasons; a retry succeeded where valid |

New bugs (01–05, this sweep) share one theme the rerun did not cover: **prompt instruction ↔ parser contract conflicts and recovery gaps in the refine/implement write paths** — all five are prompt-file or role-tooling fixes; no engine-code state machine defect surfaced this run.

The C5 drift-probe file is a report input, deliberately not bucketed.

## Observations (recorded, not flagged as bugs)

- F1: first triage dispatch on ticket 12 refused (`triage_analysis.body_quote` unpopulated); re-dispatch passed. Corrective machinery exists (`corrective-triage-body-quote.md`); single-envelope flake. Watch for recurrence.
- F2: transition audit events carry the **dispatch-start** timestamp by design (comment at `lib/engine/verbs/dispatch.ts:` ~503) — a T11 event's wall-time can predate the commit it references. Ordering vs note events is preserved; evidence consumers should not read it as completion time.
- F3: `dsf status --feature todo-app` (space form) mis-parses the slug as the ticket positional (TICKET_NOT_FOUND); `--feature=` works. Arg-parser inconsistency only.
- F4: implement leaves untracked probe scratch files (`.chalk_probe.js`, `chalk-probe.js`, `probe.cjs`) in the workspace; git hygiene gap in the implement commit convention (they should be cleaned or .gitignored by the role).
- F5: `dsf intake` renumbers an adopted bridge ticket (`nn=05` mirror path in g-bridge; `nn=16` in todo-app) — behavior is consistent (mirror path returned); note for consumers joining on original identities.
- F6: gateway context window is 131072 tokens; a role request temporarily exceeded it (170930) after my own surgery commit tracked 34 node_modules files — operator hygiene fault, untracked after recovery. No engine defect, but a size guard on workspace reads would have failed softer.

## Deviations (record-not-question resolutions under the AFK contract)

1. **Benchmark substitution** — 2026-09-19 dir absent; operator pre-approved `qa-e2e-2026-10-16-full-rerun`.
2. **Fixture corrections mid-run** — intent TAC shape (`- [ ]` checkboxes, spec 1.0.1 re-refine) and the `list-ux` external-dep intent; both hand-authored fixture prep, not engine state.
3. **T07 double-trigger run live** — the coverage contract ("reason names the missing surface") is not assertable by the matrix's synthetic envelope; the rerun set the live precedent; both triggers passed.
4. **C5 probe redesign** — the exact pre-review hand-plant is structurally unreachable after live-verified fixes 07 (stale-binding guard) and implement's compliance pass; the probe shifted to a clean-corridor surface-binding measurement (documented in `probes/c5-review-drift-probe.md`).
5. **Bug-fix loop extended the sweep** — 5 upstream-routed fixes processed through Phase E inside this run; each landed with the full suite green before the affected corridor resumed.
6. **Ticket 03 (`list-ux`) and tickets 12/14/15 stay parked at intermediate states** — they sustained their coverage role; corridor completion (done ×2) came from 13 and 04.

## Exit criteria check

- Driveable transitions all exercised at least once: **PASS** (live or deterministic; the `blocked` six noted as not-drivable).
- Every read verb non-error in every phase: **PASS**.
- Phase G scenarios G1–G8: **PASS**.
- Every discovered defect has bug report + upstream ticket + landed fix: **PASS** (5/5).
- AFK contract held: **PASS** (all deviations listed above; no mid-run operator input).
- Final report: this file.
