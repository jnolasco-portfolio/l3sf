# L3SF QA E2E Report — 2026-12-11

**Target:** `/tmp/qa-todo-app` (dummy todo CLI) and `/tmp/qa-bridge` (bridge workspace)
**Feature:** `todo-app`, plus `rm-only` (Phase D) and `g-bridge` / `g-intake` (Phase G)
**Model:** `Ornith-1.5-35B-A3B-GGUF-Q4_K_M` @ `http://lemonade:13305/v1`
**Mode:** `full`
**Sweep directory:** `.scratch/qa-e2e-2026-12-11`
**Wall clock:** 14:42 → 15:53 local, 71 minutes (live LLM dispatches plus the replay matrix)
**Status:** Complete — 26 of 26 drivable transitions exercised, 2 findings filed, no engine fix landed this pass

## Transition Coverage Matrix

Mode is `live` when the transition was driven by a real role dispatch against the
local gateway, `replay` when it was driven by the deterministic matrix
(`npm run qa-sweep`: 30 transition exercises over the 26 drivable
transitions, plus 2 spec-probe fast-forward controls; 1 test, 0 failures).

| Transition | From State | To State | Sweep stage | Mode | Evidence |
|---|---|---|---|---|---|
| T01 | needs-triage | needs-info | C1 | live | `logs/c1-02-vague-intake.log`, `logs/d-06-intake.log`, `logs/d-07-intake.log` |
| T02 | needs-triage | ready-to-spec | C1 | live | `logs/c1-01-intake.log`, `logs/c1-04-already-shipped-intake.log`, `logs/d-05-intake.log` |
| T03 | needs-triage | wontfix | C1 | live | `logs/c1-03-duplicate-intake.log` |
| T05 | needs-info | needs-triage | D | live | `logs/d-06-t05.log`, `logs/d-07-t05.log` (manual flip + re-dispatch) |
| T06 | ready-to-spec | spec-awaiting-human | C2 | live | `logs/c2-01-refine.log`, `logs/c2-04-refine.log`, `logs/c2-04-refine-2.log` |
| T07 | ready-to-spec | needs-info | D | replay | matrix row `T07` — **not reproduced live, see finding 01** |
| T08 | spec-awaiting-human | ready-to-implement | C2 | live | `logs/c2-01-t08.log` |
| T09 | spec-awaiting-human | ready-to-spec | C2 | live | `logs/c2-04-t09.log` |
| T10 | spec-awaiting-human | wontfix | C2 | live | `logs/c2-04-t10.log` |
| T11 | ready-to-implement | ready-for-ci | C3 | live | `logs/c3-01-t11.log` — commit `ff9e8f2` in the target repo |
| T12 | ready-to-implement | awaiting-human-decision | C3 | replay | matrix row `T12` |
| T13 | ready-for-ci | ready-for-review | C4 | live | `logs/c4-01-t13.log` |
| T14 | ready-for-ci | ready-to-implement | C4 | replay | matrix row `T14` |
| T16 | ready-for-ci | awaiting-human-decision | C4 | replay | matrix row `T16` |
| T17 | ready-for-review | ready-to-implement | C5 | replay | matrix row `T17` |
| T18 | ready-for-review | ready-for-verify | C5 | live | `logs/c5-01-t18.log` |
| T19 | ready-for-review | awaiting-human-decision | C5 | replay | matrix row `T19` |
| T20 | ready-for-verify | awaiting-human-decision | C6 | live | `logs/c6-01-t20.log` |
| T21 | ready-for-verify | ready-to-implement | C6 | replay | matrix row `T21` |
| T23 | ready-for-verify | awaiting-human-decision | C6 | replay | matrix row `T23` |
| T24 | awaiting-human-decision | ready-to-implement | C3 | replay | matrix row `T24` |
| T25 | awaiting-human-decision | ready-to-spec | C3 | replay | matrix row `T25` |
| T26 | awaiting-human-decision | ready-to-merge | C7 | live | `logs/c7-01-t26.log` |
| T27 | awaiting-human-decision | wontfix | C3 | replay | matrix row `T27` |
| T28 | ready-to-merge | done | C7 | live | `logs/c7-01-t28.log` |
| T29 | ready-to-merge | awaiting-human-decision | C7 | replay | matrix row `T29` |

**Not drivable live:** T04, T15, T22, T30, T31, T32 — the `blocked` family. No
role proposes `blocked` in current scope; the transitions are legal in
`lib/state-machine.ts` and are not exercised by the matrix either.

**Live walk.** Ticket `01-todo-cli-add-and-list` ran the whole chain in one
ticket, with every role prompt exercised against the live gateway:

| Step | Transition | Wall clock | Result |
|---|---|---|---|
| triage | T02 | 42s | `ready-to-spec` |
| refine | T06 | 4m51s | `spec-awaiting-human`, 18-section spec + 6 acceptance criteria |
| gate | T08 | 0s | `ready-to-implement` |
| implement | T11 | 3m51s | `ready-for-ci`, commit `ff9e8f2`, 15 passing tests in the target |
| ci | T13 | 1s | `ready-for-review` |
| review | T18 | 3m16s | `ready-for-verify` |
| verify | T20 | 2m58s | `awaiting-human-decision` |
| gate | T26 | 0s | `ready-to-merge` |
| merge | T28 | 1s | `done` |

## Execution-Mode Coverage

| Mode surface | Sweep stage | Mode | Status |
|---|---|---|---|
| One full happy-path T11→T28 walk live (agent prompts exercised) | C2–C7 | live | pass |
| Triage outcomes (basic / vague / duplicate / already-shipped) | C1 | live | pass |
| Forced-path ten (T07/T09/T10/T14/T16/T17/T19/T21/T23/T29) | C–D | replay | pass |
| Guard-skip note event asserted per replayed dispatch | C–D | replay | pass |
| T11-live spot-check | C3 | live | pass (commit `ff9e8f2` carries the implementation) |
| context7 drift probe (review vs planted surface contradiction) | C5 | live | **not run — see finding 02** |
| Benchmark comparison buckets (new / same / missing) | H | — | pass (10 benchmark bugs, 2 new) |

## Off-Engine Bridge Matrix (Phase G)

Driven over the bridge's own stdio transport (`bin/l3sf-mcp.ts`, newline-delimited
JSON-RPC), against `/tmp/qa-bridge`. Driver output: `logs/phase-g-bridge.log`.

| Scenario | Status | Evidence |
|---|---|---|
| G1 — `tools/list` partition invariant | pass | 10 tools advertised: `context7_query`, `git_status`, `l3sf_refine`, `l3sf_to_tickets`, `list_artifacts`, `read_artifact`, `read_file`, `search_content`, `search_files`, `web_search`; no state-mutating name present |
| G2 — `l3sf_refine` happy path | pass | `spec.md` written (3013 bytes), `**Research:**` stamp present, `## Changelog` present |
| G2 — `l3sf_refine` monotonic re-run | pass | `spec_version` 1.0.0 → 1.0.1, `iter` 1 → 2 |
| G3 — `l3sf_refine` missing `feature` | pass | `InvalidParams` / `-32602`, "missing required string argument 'feature'" |
| G3 — `l3sf_refine` missing intent | pass | `MissingIntent`, no `spec.md` written |
| G3 — `l3sf_refine` missing sections | pass | `MissingSections`, names all 17 absent headings |
| G3 — `l3sf_refine` brave unavailable | pass | `BraveSearchUnavailable` (second bridge with `L3SF_POLICY={"webSearch":true}`, no key) |
| G4 — `l3sf_to_tickets` happy path | pass | 3 tickets, numbered `01`–`03` in document order, each `**Status:** needs-triage` + `**Source:** .scratch/g-bridge/spec.md` + empty `## Audit` |
| G4 — `l3sf_to_tickets` idempotent | pass | second call: 3 tickets, same numbering |
| G5 — `l3sf_to_tickets` missing `feature` | pass | `InvalidParams` / `-32602` |
| G5 — `l3sf_to_tickets` missing spec | pass | `SpecNotFound` |
| G6 — bridge tickets parseable by `l3sf intake` | pass | `logs/phase-g6-intake*.log` — intake returned `{"kind":"intaked"}` and the ticket reached a canonical state; triage then closed the mirrored copy as a duplicate of the file it came from, which is the correct verdict for a ticket re-introduced from inside its own feature directory |
| G7 — state-mutating tool refused | pass | `skill_run` → `ToolNotAvailable`, "the bridge exposes only read_file, search_f…" |
| G7 — chain skills still refuse the auto-chain off-engine | pass | `tests/skills/off-engine-guard.test.ts` green |
| G8 — three-set union property test | pass | `tests/mcp/server.test.ts` + `tests/skills/off-engine-guard.test.ts` → 65 tests, 65 pass, 0 fail |

## Read-Verb Matrix (Phase F)

`logs/phase-f-verbs.log`. Every verb returned non-error output.

| Verb | Result |
|---|---|
| `l3sf status --feature=todo-app` | 7 tickets, every state in the canonical list |
| `l3sf tickets --feature=todo-app` | 7 rows, no orphan |
| `l3sf ticket 01 --feature=todo-app` | full body + `## Audit` (11 events) |
| `l3sf audit 01 --feature=todo-app` | 11 events, in order |
| `l3sf pending --approvals` | `(no pending human gates)` |
| `l3sf pending --questions` | `(no pending human gates)` |
| `l3sf boot-check` | `{"kind":"ready"}` |

## Bug List

| # | Bug | Severity | Status |
|---|---|---|---|
| 01 | `refine` applies T06 to a ticket with no lift surface instead of T07; the guard is prompt-only, and the role invents ten acceptance criteria for a one-sentence request | medium | bug report filed, ticket filed (`issues/01-refuse-t06-without-a-lift-surface.md`), **fix not landed this pass** — the change touches `lib/engine/langgraph/prompts/l3sf-refine.md` and the T06 acceptance rule, which is heavy scope under `AGENTS.md` |
| 02 | the qa-e2e skill's contract drifted from the engine in four places (benchmark path, T07 reason string, G6 expectation, Phase B verbs) | low | bug report filed, ticket filed (`issues/02-align-qa-skill-contract-with-the-engine.md`) — the skill lives outside this repository, so the edit is not covered by this repo's test surface |

Neither finding is a state-machine defect. The transition table, the decision
layer, the gate enforcement, and the bridge contract all held.

## Benchmark Comparison

The skill names `.scratch/l3sf-e2e-audit-2026-09-19/` ("27 bugs from the previous
run"). That directory does not exist in this repository, so the comparison runs
against the largest surviving full-mode sweep, `.scratch/qa-e2e-2026-10-16-full-rerun`
(10 bug reports). The substitution is recorded in finding 02.

| Bucket | Count | Entries |
|---|---|---|
| New bug (present now, absent in benchmark) | 2 | 01 refine applies T06 without a lift surface; 02 qa-skill contract drift |
| Same bug (present in both) | 0 | — |
| Missing bug (present in benchmark, absent now) | 10 | see below |

### Missing bucket, with disposition

Absence of reproduction is not proof of a fix. Each entry names the guard or the
pin that now covers it, and whether this sweep observed it live.

| Benchmark bug | Disposition | Evidence |
|---|---|---|
| 01 `t06-render-drops-lift-provenance` | not reproduced; render path covered by unit tests | `tests/engine/ticket-file-regenerate-ac.test.ts` (11 render/regenerate cases). The bridge-authored live render was not re-exercised in this sweep |
| 02 `research-preamble-rerender-not-noop` | not reproduced; same render path | `tests/engine/ticket-file-regenerate-ac.test.ts` |
| 03 `skill-t10-missing-version-flags` | fixed | the skill's Phase C2 T10 command now carries `--spec-version` / `--acceptance-criteria-version`; the live T10 in this sweep succeeded (`logs/c2-04-t10.log`) |
| 04 `implement-on-engine-self-refuses-as-off-engine` | fixed | `lib/engine/langgraph/prompts/l3sf-implement.md` states that on-engine is not a refusal reason; the live T11 succeeded (`logs/c3-01-t11.log`) |
| 05 `implement-budget-exhaustion-misreported` | obsolete | the native role loop that owned the step budget was retired (`96755b7 refactor(engine): delete the native role loop`, ADR-0030); the reported code path no longer exists |
| 06 `implement-t11-accepted-without-create-commit` | fixed | newness guard in `lib/engine/verbs/dispatch.ts` (creates a new commit, refuses a stale SHA) plus `tests/engine/t11-commit-completeness.test.ts`; the live T11 produced a real commit `ff9e8f2` |
| 07 `review-pins-stale-commit-from-t11-envelope` | fixed | stale-binding refusal in `lib/engine/verbs/dispatch.ts` plus `tests/engine/verbs/dispatch-review-stale.test.ts` (7 cases); observed live in this sweep when the target tree had moved past the binding |
| 08 `implement-reset-rewinds-branch` | fixed by prompt | `a784b1f fix(implement-prompt): binding-refresh carve-out for the T14 reset corridor`; the implement prompt no longer contains any `git reset` instruction |
| 09 `t23-ship-route-cannot-merge` | not reproduced; covered by the matrix | `tests/qa-e2e/full-transition-matrix.test.ts` drives the T23 → T26 → T29 chain and passes |
| 10 `empty-envelope-refusal-promises-redispatch` | fixed | the corrective re-dispatch path runs after a failed dispatch (`lib/engine/verbs/dispatch.ts`), covered by `tests/engine/verbs/dispatch-corrective.test.ts` |

## Record-Not-Question Resolutions (AFK contract)

Every ambiguity resolved by record, none by a mid-run question.

| Ambiguity | Resolution |
|---|---|
| `04-already-shipped` expected T03, triage answered T02 | The sweep's premise was wrong, not the engine. At intake the target had no `--help` support, so the request was new work. The ticket was then used for the T09 and T10 rows instead |
| T05 re-dispatch on ticket `06` produced T03, not T02 | Triage read the answers in `## Comments` and closed the request as already-implemented by ticket `01` (`src/cli.js`, open-before-done). Correct verdict. Ticket `07` was then used to drive T05 → T02 |
| T07 source-absent trigger did not fire | Filed as finding 01. The matrix covers T07; the live gap is recorded, not papered over |
| G6: `l3sf intake` did not leave the ticket at `needs-triage` | Recorded as finding 02, item 3. The intake succeeded and the ticket reached a canonical state; triage's duplicate verdict on a re-introduced copy is correct |
| Phase B could not run `/l3sf-to-spec` and `/l3sf-to-tickets` as CLI verbs | Neither verb exists. The bridge (`l3sf_refine` → `l3sf_to_tickets`) was used instead, in Phase G, and its output was admitted to the engine through `l3sf intake`. Recorded as finding 02, item 4 |
| The context7 drift probe (C5) was not run | It needs a reviewed ticket whose spec carries a non-null `context7_id` binding, and a planted surface contradiction in the reviewed code. Ticket `01`'s spec resolved no library, so there was no binding to contradict. The probe is measurement only and its absence does not affect the transition coverage. Recorded here rather than skipped silently |

## Artifacts

| Path | What |
|---|---|
| `logs/` | every command's output for the whole sweep (32 files) |
| `bug-reports/01-refine-applies-t06-without-a-lift-surface.md` | finding 01 |
| `bug-reports/02-qa-skill-contract-drift.md` | finding 02 |
| `issues/01-refuse-t06-without-a-lift-surface.md` | implementer-ready ticket for finding 01 |
| `issues/02-align-qa-skill-contract-with-the-engine.md` | implementer-ready ticket for finding 02 |
| `render-demo.py` | the renderer that produced `docs/assets/demo-e2e.gif` from these logs (needs Pillow; picks a monospace font from the system, falls back to Pillow's default) |
| `timeline.json` | the measured step times the renderer paces the demo from |
| `docs/assets/demo-e2e.gif` | the sweep, rendered from the captured transcript |
| `docs/assets/demo-smoke.gif`, `01-smoke.png`, `02-route.png` | captured from a recorded `npm run smoke` run; no committed generator, re-record to refresh them |
