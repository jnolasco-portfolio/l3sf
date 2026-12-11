# L3SF QA — the corridor run, 2026-10-22

- **Target:** `/tmp/qa-todo-app`, rebuilt from scratch twice (the 2026-10-20 sweep's target and the first two tickets of this run were each wiped by a host restart), feature `todo-app`
- **Runs:** tickets `03` (FR-1 — the CLI) and `04` (FR-2 — the HTTP API), then a rebuild and ticket `01` (static assets) with all nine fixes in place — see § Run 3
- **Engine:** `main`, from `7acdfe0` to `1feccb7` — the anti-thrash guards, the commit-artifact prompt fix, the A/B harness, and the twelve `corridor-2026-10-22/*` fixes these runs produced
- **Model route:** `Ornith-1.5-35B-A3B-GGUF-Q4_K_M` @ `http://lemonade:13305/v1`, reasoning on, `L3SF_OPENAI_TIMEOUT_MS=1800000`
- **Result:** **all three tickets reached `done`.** Three commits, 22 + 7 tests green, a clean tree.

**Why this run exists.** The harness A/B measures one line on one file. The corridor measures the
workflow: the implement role, the CI gate in the pinned checkout, the review role, the verify
role against the exact-commit pin, and the human gates. It had not been run since 2026-10-20, and
the code had changed a great deal since.

## Ticket 03 — FR-1, the CLI

| Step | Transition | Status | Steps | Wall |
|---|---|---|---|---|
| 1 | T02 needs-triage → ready-to-spec | ✅ | 7 | 16 s |
| 2 | T06 refine (feature ticket 01) | ✅ → spec-awaiting-human | 8 | 489 s |
| 3 | T08 spec gate | ✅ → ready-to-implement | — | — |
| 4 | T02 + T06 (slice ticket 03) | ✅ → spec-awaiting-human | 10 | 240 s |
| 5 | T08 spec gate | ✅ → ready-to-implement | — | — |
| 6 | T11 implement (a) | ❌ **T12 — library surface contradiction** | 22 | 165 s |
| 7 | T24 human gate: `iterate` | ✅ → ready-to-implement | — | — |
| 8 | T11 implement (b) | ❌ **refused — wall-clock budget, 613 s of 600 s** | 40 | 613 s |
| 9 | T11 implement (c) | ✅ → ready-for-ci (binding refresh) | 18 | 248 s |
| 10 | T13 CI, in the pinned checkout | ✅ → ready-for-review | 1 | 2 s |
| 11 | T18 review | ✅ → ready-for-verify | 10 | 155 s |
| 12 | T20 verify (a) | ❌ **refused — storm detector, 8 `run_tests` in a row** | 23 | 63 s |
| 13 | T20 verify (b) | ✅ → awaiting-human-decision | 27 | 186 s |
| 14 | T26 human gate: `ship` | ✅ → ready-to-merge | — | — |
| 15 | T28 merge | ✅ → **done** | — | — |

**Three implement attempts and two verify attempts.** The 2026-10-20 sweep's same ticket took six
implement attempts and four verify attempts (three refusals plus a pass).

**What the commit carried.** `fd7ca5df` — the ticket body, the spec, `src/cli.ts`,
`src/storage.ts`, `src/todos.ts`, `tests/cli.test.ts`. 585 insertions, 10/10 green, no helper
files left in the tree.

## Ticket 04 — FR-2, the HTTP API

| Step | Transition | Status | Steps | Wall |
|---|---|---|---|---|
| 1 | T02 + T06 | ✅ → spec-awaiting-human | 14 | 610 s |
| 2 | T08 spec gate | ✅ → ready-to-implement | — | — |
| 3 | T11 implement (a) | ❌ **T12 — state 3, the role's own diagnosis** | 40 | 554 s |
| 4 | T24 human gate: `iterate` | ✅ → ready-to-implement | — | — |
| 5 | T11 implement (b) | ❌ **refused — D2, three `run_command` failures** | 8 | 242 s |
| 6 | T11 implement (c) | ✅ → ready-for-ci | 24 | 361 s |
| 7 | T13 CI, in the pinned checkout | ✅ → ready-for-review | 1 | 2 s |
| 8 | T18 review (a) | ❌ **refused — review budget, 357 s of 300 s** | 14 | 357 s |
| 9 | T18 review (b) | ✅ → ready-for-verify | 14 | 126 s |
| 10 | T20 verify | ✅ → awaiting-human-decision | — | — |
| 11 | T26 human gate: `ship` | ✅ → ready-to-merge | — | — |
| 12 | T28 merge | ✅ → **done** | — | — |

**What the commit carried.** `d67624f` — the ticket body, the spec, `src/server.ts`,
`src/storage.ts`, `tests/server.test.ts`. 522 insertions, 22/22 green.

**The review approved with 0 blocking findings out of 4**, and recorded "zod@4.6.7 surface
unverified via context7" as a non-blocking finding — the role said what it could not verify.

**The verify captured the environment with `run_command`** — `node --version -> v24.21.0`,
`python3 -c 'import platform; ...'` — which is the `corridor-2026-10-22/06` fix working. Before
it, the verify role had no way to fill in a field its own envelope requires.

## Run 3 — rebuilt, and re-run with all nine fixes in place

The target was wiped by a host restart after tickets 03 and 04, so this run rebuilt it from the
feature request with `rebuild-target.sh` (in this directory, not in `/tmp` — the last rebuild
script was wiped with the target twice). Ticket `01` (static assets) drove the whole corridor:

| Step | Transition | Status | Steps | Wall |
|---|---|---|---|---|
| 1 | T02 triage | ✅ → ready-to-spec | not traced | — |
| 2 | T06 refine | ✅ → spec-awaiting-human | not traced | — |
| 3 | T08 spec gate | ✅ → ready-to-implement | — | — |
| 4 | T11 implement (a) | ❌ **refused — `write_todo` bound, 5 consecutive planning steps** | 16 | — |
| 5 | T11 implement (b) | ❌ **refused — wall-clock budget, 2,271 s of 1,300 s** | 21 | 2,271 s |
| 6 | T11 implement (c) | ✅ → ready-for-ci | 27 | 400 s |
| 7 | T13 CI, in the pinned checkout | ✅ → ready-for-review | 2 CI steps | — |
| 8 | T18 review | ✅ → ready-for-verify | 16 | 153 s |
| 9 | T20 verify | ✅ → awaiting-human-decision | 15 | 93 s |
| 10 | T26 human gate: `ship` | ✅ → ready-to-merge | — | — |
| 11 | T28 merge | ✅ → **done** | — | — |

**The commit.** `d6282f7` — `src/server.ts`, `tests/server.test.ts`, the spec, the ticket,
`tsconfig.json` (+1 line: `allowImportingTsExtensions`, required because the tests import `.ts`
under `NodeNext`). 378 insertions, 7/7 tests green, `tsc --noEmit` clean.

**What the nine fixes look like in this run.** The spec's eight criteria cover all three
functional requirements, so the `09` rule held on a fresh spec produced by the role, not on a
hand-edited one. Verify passed on its **first** attempt with all eight criteria (`AC-1..AC-8`),
against the exact-commit pin, and captured the environment with `run_command` — the `06` fix
working. Review returned 0 blocking findings of 5.

**Two refusals, both new defects, both in the guards again.** The `write_todo` bound killed an
implement dispatch one step after the longest legitimate planning run the same run produced
(`10`), and a single tool call sat silent for 1,803 s — 138% of the implement budget — because the
role's command inherited the *agent's* idle timeout (`11`). Both are now fixed, sized by the
program's standing rule: at least twice the longest legitimate observation for the role.

## Run 4 — the trimmed implement prompt (2026-10-22, ticket `13`)

Ticket `13` cut the implement prompt from 28,634 to 18,663 bytes. The target was rebuilt again, so
this is the first run whose implement did the whole implementation from a fresh tree: run 3's
successful attempt (c) finished a tree that attempt (b) had already written.

| Step | Transition | Status | Steps | Wall |
|---|---|---|---|---|
| 1 | T02 triage | ✅ → ready-to-spec | — | — |
| 2 | T06 refine | ✅ → spec-awaiting-human | — | — |
| 3 | T08 spec gate | ✅ → ready-to-implement | — | — |
| 4 | T11 implement | ✅ → ready-for-ci | 75 | 854 s |
| 5 | T13 CI, in the pinned checkout | ✅ → ready-for-review | 2 CI steps | 1.3 s |
| 6 | T18 review | ✅ → ready-for-verify | — | 445 s |
| 7 | T20 verify | ✅ → awaiting-human-decision | — | 160 s |
| 8 | T26 human gate: `ship` | ✅ → ready-to-merge | — | — |
| 9 | T28 merge | ✅ → **done** | — | — |

No refusals, no human iterations, no new defect. **The commit.** `37ecda0` — `src/server.ts`,
`tests/server.test.ts`, the spec, the ticket, `tsconfig.json` (+1 line:
`allowImportingTsExtensions`, the same reason as run 3). 445 insertions, 7/7 tests green,
`tsc --noEmit` clean. Review returned **0 blocking findings of 1** (an unused `pathToFileURL`
import). Verify passed on its **first** attempt with all eight criteria at the exact-commit pin and
the environment captured with `run_command`.

**The prompt, measured on the route.** Both revisions posted to `/v1/chat/completions` as the only
message, `max_tokens: 1`, reading `usage.prompt_tokens` from the same model the engine uses:

| | bytes | prompt tokens |
|---|---|---|
| before (`13`) | 28,634 | 6,753 |
| after (`13`) | 18,663 | 4,491 |
| delta | −9,971 (−34.8%) | **−2,262 per step (−33.5%)** |

**What the dispatch numbers do not say.** Step-0 input was 11,121 tokens here against 16,917 in run
3's attempt (c), and wall was 854 s against 400 s. Neither difference is the prompt: attempt (c)
carried two failed dispatches' audit rows in its ticket, and it had 27 steps of work left rather
than 75 because the tree was already written. One run per side, with 2.8× step-count variance
between runs of the same ticket, cannot attribute wall time — the honest statement is that no
comparable before-run exists on this route.

**What the run does say about where the cost is.** Total input tokens: **2,554,150 across 75 steps**
(mean 34,055) here, against 764,681 across 27 (mean 28,322) in run 3. The prompt's 4,491 tokens are
40% of step 0 and 13% of the mean step; the 48 extra steps cost ~1.79M tokens, roughly ten times
what the cut saves over the whole dispatch. **The prompt is not the lever on a dispatch's cost. Step
count and context growth are.** Cutting the other seven prompts is 34% of 4,491 tokens each, not a
fix for a 75-step run.

**One thing it changed.** 854 s is now the longest legitimate implement observation. The standing
sizing rule — a guard must sit at least twice the longest legitimate observation — put the implement
budget at ≥1,708 s, and it was 1,300 s (1.5×). Raised to 1,800 s as
`corridor-2026-10-22/14`; the wall-clock test now derives its over-budget step from the constant so
it cannot rot the next time the budget moves.

## Run 5 — the dependency artifact, end to end (2026-10-22, tickets `15`–`18`)

Runs 3 and 4 produced specs whose `## External Dependencies` looked right and parsed to **zero
resolved dependencies**: no `**Resolved Libraries:**` preamble, and an implement dispatch that
grounded express from the installed package instead of the spec. Four defects sat behind that, all
landed here, and this run is the end-to-end check that the artifact now works.

| Step | Transition | Status | Steps | Wall |
|---|---|---|---|---|
| 1 | T02 triage | ✅ → ready-to-spec | 10 | 30 s |
| 2 | T06 refine | ✅ → spec-awaiting-human | 12 | 150 s |
| — | research, inside refine's `skill_run` | ✅ 3 `context7_query` + 1 `web_search` | 7 | 42 s |
| 3 | T08 spec gate | ✅ → ready-to-implement | — | — |
| 4 | T11 implement | ✅ → ready-for-ci | 32 | 430 s |
| 5 | T13 CI, in the pinned checkout | ✅ → ready-for-review | 2 CI steps | — |
| 6 | T18 review | ✅ → ready-for-verify | 15 | 145 s |
| 7 | T20 verify | ⚠️ refused (anti-thrash), then ✅ on retry | 23 → 27 | 287 s |
| 8 | T26 human gate: `ship` | ✅ → ready-to-merge | — | — |
| 9 | T28 merge | ✅ → **done** | — | — |

**The artifact, measured.** The fresh spec's `## External Dependencies` parses to **3 resolved
entries**, one per installed library, each with the installed version, the context7 id, a surface
excerpt and its source URL:

| entry | version | context7 id | surface | source |
|---|---|---|---|---|
| express | 5.3.0 | `/expressjs/express` | 458 chars | github.com/expressjs/express/…/express.static.js |
| zod | 4.6.7 | `/colinhacks/zod` | 341 chars | github.com/colinhacks/zod/…/api.mdx |
| typescript | 5.9.0 | `/microsoft/typescript` | 285 chars | github.com/microsoft/typescript/…/tsconfig.schema.json |

It propagates: the ticket preamble reads `**Resolved Libraries:** express@5.3.0 (/expressjs/express),
zod@4.6.7 (/colinhacks/zod), typescript@5.9.0 (/microsoft/typescript)`, and the orchestrator's audit
row says `resolved libraries re-rendered from spec.md External Dependencies (libraries=3)`.

It reaches the implementer: the dispatch made **0 `context7_query` calls** and grounded express from
the pinned surface — its own trace says "express surface confirmed", then "serve-static falls
through (`next()`) on errors with `statusCode < 400`", which is the surface text, not something it
could read out of the installed package without reading `node_modules`. Compare run 4: three
`node_modules` reads and no pinned surface. The commit is `3d5782a` — `src/server.ts`,
`tests/server.test.ts`, the spec, the ticket, `tsconfig.json` (+1 line); 368 insertions, 6/6 tests
green, `tsc --noEmit` clean, review 0 blocking of 2, verify 14/14.

**The probe that found three of the four defects.** Research was exercised standalone: the same
`runAgent({ role: "research", prompt: renderSkillPrompt(...) })` shape refine's `skill_run` sends,
against the corridor target.

| | runs | passed | what the failures were |
|---|---|---|---|
| before `15`–`18` | 4 | 1 | `adr_compliance.0.adr_id: Invalid string` (×2), `recommendations.*.source_url: Invalid URL` (×2) |
| after `18` | 3 | **3** | — |

The one pre-fix artifact that parsed carried `name: "express@5.3.0"` with `version: "5.1.0"` against
an installed 5.3.0. All three post-fix artifacts carry `name: "express"`, `version: "5.3.0"`,
`adr_compliance: []` and a real surface (218–474 chars). Each pre-fix death ended the whole refine
dispatch, because refine's `skill_run` has no retry of its own.

**One observation, not a claim of a defect.** Verify's first attempt in this run was refused by the
anti-thrash guard after nine consecutive `run_command` calls (the guard message: "That is not a
procedure. Re-run the dispatch"), and the retry passed 14/14 in 287 s. The guard did what it is for
— it refused instead of burning the budget — but a legitimate verify that needs several environment
probes can trip it, and one retry is the current cost. Two data points would not justify a change;
this is one.

**Wall-clock caveat.** Run 5's implement (32 steps, 430 s) is not comparable to run 4's (75 steps,
854 s): different dispatch, and run 4's ticket carried two failed dispatches' audit rows. The step
counts differ by 2.3× for the same ticket, which is the same variance run 4 already measured.

## Run 6 — where the context goes, and what compaction buys (2026-10-22, tickets `19`–`20`)

Run 5's implement cost 801,133 input tokens over 32 steps; run 4's cost 2,554,150 over 75. Every
step re-sends the whole conversation, so the growth is visible in the trace's `in=` column but not
its source. Compaction could not be chosen from a total, so the total was split first.

**Attribution (`19`).** The trace now prints what each step added by part, and the run's totals.
Run 6's baseline implement dispatch: 53 steps, **1,554,712 input tokens**, mean 29,334, 11,121 →
40,294 (+560/step). Of the 87,609 characters it added:

| part | chars | share |
|---|---|---|
| tool results | 64,464 | 73.6% |
| tool-call arguments | 18,091 | 20.7% |
| assistant text | 5,054 | 5.8% |

`read_file` alone was 50,851 characters — 79% of all tool results. The prompt ended 3.6× larger than
it started, and the extra was mostly results the model had already acted on.

**Compaction (`20`).** `compactToolResults` keeps the newest four tool-result messages verbatim and
retains older results only while the total stays under 24,000 characters (twice the longest
legitimate observation for these roles). Older results become a text marker naming the tool, the
size, and how to re-run it. Tool-call arguments stay verbatim. `L3SF_CONTEXT_BUDGET_CHARS` overrides
the budget and `0` disables it.

| dispatch | compaction | steps | input tokens | mean/step | final prompt | growth | commit |
|---|---|---|---|---|---|---|---|
| 6 baseline | off | 53 | 1,554,712 | 29,334 | 40,294 | 29,173 | yes (step 52) |
| B | on | 54 | 1,047,246 | **19,393** | 24,795 | 13,674 | **no** |
| C | on | 33 | 637,181 | **19,309** | 23,280 | 12,159 | yes (step 32) |

The step-independent number is the mean input tokens per step: **29,334 → 19,393 (−33.9%)** and
**19,309 (−34.2%)**. Totals differ by more (B −33%, C −59%) because step counts differ, and run B
did *more* probing than the baseline — 104,809 characters of tool results against 64,464 — while
still sending 33% fewer input tokens.

**Run B did not commit.** At step 53 the model ended the conversation — "Understood — I'll wait for
your response before proceeding" — with the files written and nothing committed. Its envelope then
claimed a commit with a placeholder SHA and the schema refused it (`ENVELOPE_PARSE_FAILED`), which
is the guard doing its job. One compacted sample failed this way and one landed; both baselines
(runs 5 and 6) landed. Two samples do not separate a compaction effect from the local model's
variance, so this is recorded as an observation, not attributed.

**Run C landed, passed review, and closed.** The commit is `1e5bb51`, review took T13 → T18, and
verify was refused twice: first after eight consecutive `run_command` calls, then after three
consecutive failing `run_command` calls. Both refusals named the tool and neither named the
arguments or the error (defect 18). With the failed-call trace from `21` in place, a third dispatch
passed T20 in **16 steps / 95 s** and the six failures became readable in one look:

- three `run_command` calls passing a whole command line as the binary — `uname -s`, `node
  --version`, `npm --version` (defect 19);
- two `read_file` calls on absolute paths in the target repo while verify's workspace is the pinned
  checkout `/tmp/l3sf-pinned-1e5bb518abac-…` (defect 20);
- one `write_todo` completing an id that did not exist.

The human gate shipped it and T28 closed the ticket: run C is `done` end to end with compaction on.

**Wall clock does not follow input tokens.** Baseline 555 s / 53 steps (10.5 s/step), B 664 s / 54
(12.3 s/step), C 234 s / 33 (7.1 s/step). Compaction lowers what each step costs to send; it does
not shorten the step. The wall clock stays a function of step count.

## Eight more defects these probes found

### 13. The refine prompt wrote a dependency shape the reader could not parse — `corridor-2026-10-22/15`

The prompt told refine to write `- <name>@<version> (<context7_id>) — <surface>` and
called it "the exact shape the Orchestrator's resolved-library reader parses". `RESOLVED_ENTRY_PATTERN`
accepts a trailing `: <why>` clause and reads the surface only from an indented `surface:` sub-line,
so run 4's five rows parsed to **0 entries**. The prompt now prescribes the renderer's three-line
shape, states both unresolved forms, and says why the inline surface parses as nothing; a test
round-trips the prompt's own example through `parseResolvedDependencies`, so the two cannot drift
again.

### 14. The research prompt claimed every ticket has an ADR — `corridor-2026-10-22/16`

The hard rules said "Every ticket has at least one applicable ADR". On the greenfield target that is
false, the model answered `"adr_id": "none"`, the schema requires `/^ADR-\d{4}$/`, and one made-up id
ended the research phase. The rule now says a ticket with no applicable ADR emits `adr_compliance:
[]`, and step 5 names the no-`## Applicable ADRs` case.

### 15. Research had no corrective round — `corridor-2026-10-22/17`

Every other role passes `correctivePrompt: sections.corrective` and re-parses once on a schema miss;
research passed nothing. Three of four probe runs died on a single malformed field. Research now gets
the same one retry, and the prompt states the four rules whose violation is what fails: empty
`adr_compliance` when no ADR applies, absolute-or-null `source_url`, bare `name` with the installed
`version`, non-empty required strings.

### 16. Research never saw its role prompt — `corridor-2026-10-22/18`

`renderPrompt` treats a supplied prompt as a *replacement* for the role prompt file, and the skill
bridge always supplies one. Research is reachable only through that bridge, so it ran on the
invocation JSON alone — no procedure, no hard rules, no output contract, and no corrective section
even after `17` added one. Two probe runs proved it: both said "envelope parse failed with no
corrective round" while the section sat unused in the file. `withInvocationUserTurn` appends the
invocation as a second `## Phase-1 user prompt` turn, keeping the file's system and corrective slots
verbatim.

### 17. The trace reported tokens but not where they came from — `corridor-2026-10-22/19`

`in=` per step showed the conversation growing and nothing about what grew it. A 40-character
sentence, a 4 KB `write_file` body and a 9 KB tool result are the same token delta, and choosing
what to compact from that delta is a guess. `contextSizesOf` measures each step's text, tool-call
arguments and tool results (JSON payload characters, per tool name); the trace prints the split per
step and the run's totals plus the top three contributors at loop end. The split is what picked
tool results — 73.6% of the growth, `read_file` 79% of those — as the thing to elide.

### 18. The trace cannot say what a thrash refusal was about — `corridor-2026-10-22/21`

Run C's verify was refused twice, both times over `run_command`: eight calls in a row, then three
consecutive failures. The trace showed the tool name, the size of its arguments and `tool_results:0`
with 0 ms of tool time — the tool threw before running — but not the arguments and not the error
text, and the guard's message names the tool only. The next move was a re-run rather than a fix.

`toolFailuresOf` now prints one line per failed call: tool name, JSON arguments truncated at 200
characters, error message truncated at 400, both saying how much was dropped, and the loop-end line
carries the run's failure count. On run C's third verify dispatch it named all six failures at once
and produced defects 19 and 20 below. A diagnosability fix that pays for itself in one run is worth
landing before the thing it diagnoses.

### 19. `run_command`'s `command` field reads as a command line — `corridor-2026-10-22/22`

Three calls in one verify step passed the whole command line as the binary: `{"command":"uname -s"}`,
`{"command":"node --version"}`, `{"command":"npm --version"}`. The tool refused each with a message
listing the allowlisted binaries, and the model repeated the same shape with a different binary.
The schema is `{ command: string, args?: string[] }` and the description says "Run an allowlisted
command with a real argument list" — a model reads `command` as the command line and `args` as
optional extra. Nothing in the refusal says "put the flags in `args`", and nothing in the
description says `command` is one binary name. Either the field needs to say what it is, or the
refusal needs to name the fix.

`22` does both, and fixes the deeper half: the verify prompt itself prescribed `uname -s`,
`sha256sum` and `node --version`, none of which the allowlist carries, and claimed no hashing tool
was wired while `python3` was. Step 4 now gives one call per environment field in the tool's own
shape, and the description and refusal message state that `command` is one binary name.

### 20. Verify is handed the target's absolute paths but runs in the pinned checkout — `corridor-2026-10-22/23`

Verify's workspace is `/tmp/l3sf-pinned-<sha>`, the exact-commit checkout. Its prompt carries the
ticket and spec as absolute paths under the target repo, and both `read_file` calls on those paths
were refused: "workspace escape denied … resolves outside workspace root". The role recovered by
searching the checkout, which costs steps and teaches nothing. A path the prompt supplies should
either be relative to the workspace the role actually runs in, or be accepted by it.

`23` renders both contract paths relative to the role's workspace and emits the `spec_path` line the
prompts promise. The pinned checkout already overlays `.scratch/`, so the relative path reaches the
live ticket and spec.

### 21. `body_quote` is checked after the dispatch, so a quoting slip costs a whole retry

Triage must return `body_quote`: a verbatim substring of the ticket body. The envelope schema only
checks `min(16)`; the substring check runs in the engine *after* the role returns, and a miss
triggers one corrective re-dispatch carrying the ticket body inline. Across four corridor runs on
the same ticket the model failed that check twice, both times by wrapping a real sentence in quote
characters that the ticket does not contain:

    "GET /health` returns `200` with the JSON body `{"status":"ok"}`."

Every character is present in the ticket except the two outer `"`, so the check rejects a quote the
model believes is verbatim, and the recovery costs a full second dispatch (7–16 steps, 60–120 s on
the carrier; 8 steps, 39 s native).

The check is right — a hallucinated quote must not pass. The placement is wrong: on the opencode
carrier the envelope is a tool call, so `submit_envelope` can run the substring check against the
ticket and reject the envelope *inside* the model's own loop, where the model corrects for the cost
of one tool result instead of one dispatch. That is the next slice, not this one.

## The twelve defects these runs found

Every one of them is a defect in L3SF. Eleven blocked a corridor step; the ninth, found while
planning the third ticket, let the corridor pass a requirement with nothing to verify it against,
and the twelfth was a prompt describing a spec shape that does not exist.

### 1. The error detector fired on a read — `corridor-2026-10-22/01`

The refine role's research sub-skill failed with "a `read_file` tool failing in 3 consecutive
steps", and the spec that came out had **no research grounding in it at all** — the role said so
in its envelope.

The research role's step 2 is a repo survey. A survey probes paths, and some are directories or
missing files. Three consecutive unreadable paths in a row is the survey doing its job, and a
failed read is not something the role can fix by trying harder. The error detector now counts
only the tools that change or run something.

**This was a regression I introduced 90 minutes earlier.** The micro-suite never exercises the
research role, so nothing caught it. The corridor did, in the first dispatch.

### 2. `read_file` on a directory threw an opaque `EISDIR` — `corridor-2026-10-22/02`

`readFile` called `readFile(path, "utf8")`, and on a directory that throws. A role that cannot
tell "the tool failed" from "that path is a directory" retries, and then gives up. It now
answers what the path is and names the tool that lists it.

### 3. The refine role could not produce the spec artifact — `corridor-2026-10-22/03`

The first T06 was refused:

```
transition T06 requires an output artifact of type [specification] but none was produced
```

The role had written the spec and said so. Its envelope says why: *"I cannot compute the SHA256
without a hash tool available in my tool set (the `hash_file` skill isn't registered, and I have
no shell)."*

The refine role's surface has no shell and no hash tool, and the prompt's artifact example
demanded a `content_sha256` the canonical schema requires. The role had **no legal row to emit**.
The role now names the file it wrote and the engine hashes that file — the worker's file stays
authoritative, so nothing is transcribed and nothing can be garbled.

### 4. The implement budget fired on a legitimate run — `corridor-2026-10-22/04`

The second implement attempt was refused at "613s of its 600s wall-clock budget across 40
steps". The run was not thrashing: it was a red-green cycle on a real bug the role had found in
its own implementation, and at step 39 it wrote *"The manual repro shows a real bug: `add beta`
printed `28136bd0` (same as alpha) but stored a different id `315b204`"*.

The budget was sized from the FR-3 measurement — 283-314 s for a legitimate run, 991-1,315 s for
a thrashing one — and 600 s was twice the former. But FR-3 was 24 steps and FR-1 is seven
acceptance criteria. **A legitimate run's cost scales with the ticket, and the budget was sized
from one ticket.**

### 5. The spec paraphrased the researched surface — `corridor-2026-10-22/05`

The first implement attempt stopped at T12 with a precise diagnosis:

> "Library surface contradiction: spec pins zod@4.6.7 core namespace (z.core.$ZodObject,
> .passthrough(), z.$ZodError/issues[]) but the installed package does not expose that surface —
> core $Zod* constructors throw 'Cannot redefine property: _zod' at module scope and
> z.$ZodError is undefined."

The contradiction is real. The installed zod@4.6.7 exposes `z.core.$ZodError` and the public
`z.ZodError`; it does not expose `z.$ZodError`. Every other symbol the spec pins is present.
The spec had dropped the `core.` prefix from one symbol.

The two role prompts disagreed about what `## External Dependencies` carries. The refine prompt
specified the bullet's prefix and said nothing about the surface, so the role paraphrased the
researched excerpt and renamed a symbol doing it. The implement prompt grounds against that text
and compares it with the installed package, so it found the contradiction and stopped rather than
coding against a surface that is not there.

**The workflow worked. The spec did not.** Both prompts now say the excerpt is carried verbatim.

### 6. The verify role could not capture the environment — `corridor-2026-10-22/06`

The first T20 was refused by the storm detector: "the role called `run_tests` 8 times in a row
without anything in between". The trace shows what it was doing — *"The `run_tests` tool is
restricted to test runners"*, *"Let me write a small helper script to capture the git hash and OS
cleanly"*, *"The tool wrapper is mangling the inline script"*.

The verify role's surface has no `run_command`, and `run_tests` is restricted to test runners.
But the prompt tells the role to capture `operating_system` (`uname -s`) and `runtime_versions`
(`node --version`), and the envelope's schema makes `operating_system` a **required non-empty
string** and `runtime_versions` a required record.

**The role was structurally unable to produce a field its own envelope requires**, so it kept
calling the only tool that runs commands. This is the 2026-10-20 sweep's finding #1, still
unfixed six weeks later.

### 7. The step ceiling bound on legitimate work — `corridor-2026-10-22/07`

Ticket 04's first implement attempt was stopped by the **40-step ceiling** at 554 s, with 346 s
of its budget left. The plan has said for a while that the ceiling is a backstop at 200 and the
budget is the limiter; the ceiling was never raised. It is 200 now.

The run it stopped ended in an honest state-3 incomplete dispatch:

> "State 3 incomplete dispatch: code authored, suite failing, no commit. Not a scope divergence
> (state 2) and not a landed commit (state 1). ... POST /api/todos returns 500 ... One assertion
> (malformed .todo.json) over-matches the SyntaxError message substring 'at position 0' with the
> /at .*/ stack-leak check. Fix the POST handler and tighten that assertion, then re-dispatch to
> finish and commit."

A specific diagnosis and a specific remedy, stopped for having taken 40 steps.

### 8. The budgets were sized from one measurement — `corridor-2026-10-22/08`

The review role's budget (300 s) stopped a review at 357 s that was one step from its verdict:
*"No repo standards docs or ADRs exist in this QA repo. I have everything needed to..."*

Every budget is now **twice the longest legitimate observation for its role**, measured over
this run, and a test asserts the rule against the table. The table also says what the budget is
for: a backstop that must not fire on legitimate work. The measured thrash range (991-1,315 s)
is deliberately *inside* the implement budget, because the anti-thrash detectors stop a thrash at
step 3 to step 8 with a diagnosis, and the budget's only job is not to fire on real work.

### 9. A slice with no acceptance criterion is not a slice — `corridor-2026-10-22/09`

Found while planning the third ticket (FR-3, static assets), against the record of the 2026-10-20
sweep. The spec's `## Testable Acceptance Criteria` lists AC-1..AC-13 and **none of them covers
FR-3**, so a FR-3 slice ships with an empty checklist. That ticket went through T11, T13, T18 and
T20 in the sweep: the implement role worked from the requirement text (fine), and the **verify role
invented a criterion id (`FR-3`)** for the requirement — an id that appears nowhere in the spec, so
the verification record could not be joined back to the contract it verified.

The spec's `## Functional Requirements` and `## Testable Acceptance Criteria` are two views of one
contract, and nothing checked that they agreed. The gap is not mechanically checkable as a
spec-level rule — an AC does not name the FR it covers, so "every FR has an AC" has no
machine-readable link — so the guard sits at the slice, where it is checkable:

- An implement dispatch refuses a ticket that carries a `**Source:**` pointer to a durable spec and
  no active acceptance criterion (`TICKET_NO_ACCEPTANCE_CRITERIA`). Scoped to slices: a hand-written
  ticket with no source pointer is the operator's own scoping, and the human gates are there for it.
- The refine prompt requires a criterion for every functional requirement and says an uncovered
  requirement is a gap in the spec, not something the downstream roles work around.
- The verify prompt says its criteria are the spec's, named by their own ids, and that a requirement
  with no criterion is a gap in the SPEC — not a criterion for the role to write.

### 10. A role's tool command outlived the dispatch budget — `corridor-2026-10-22/10`

`step 20 finish=tool-calls tools=run_command t=1803404ms` — one call, silent, 1,803 s. The
implement budget is 1,300 s, so the call consumed 138% of it and the dispatch was over before the
watchdog fired. The refusal said *"the work needs a smaller scope or a faster route"*: the work was
fine, the command hung (a test left an Express server listening, so `node --test` never exited).

The workspace seam ran every command through `spawn.run` with no explicit idle timeout, so it
inherited `DEFAULT_IDLE_TIMEOUT_MS = 1_800_000` — the **agent** timeout, sized for a model that may
legitimately think for minutes. A tool command has the opposite shape: two minutes of silence means
hung. `TOOL_IDLE_TIMEOUT_MS` is 120 s, passed by the seam, sized below the smallest role budget and
at most half of it, and a killed command's result now names the command, the silence and the fact
that a timeout ended it. The agent spawn keeps its 1,800 s.

### 11. The planning bound sat on the legitimate ceiling — `corridor-2026-10-22/11`

`WRITE_TODO_LOOP_LIMIT` was 4. The same run measured the legitimate ceiling: a review role grounding
one item per library used **four** consecutive planning steps (log `15-ticket01-t18.log`, steps
5-8) — one step short of the kill — and an implement dispatch was killed at five with a nearly
complete envelope in hand.

The bound came from one observation in a bug report, not from a measurement of legitimate work. It
is 8 now: the program's standing rule, twice the longest legitimate observation. The third time this
exact failure has been fixed for a wall-clock budget (`/04`, `/07`, `/08`) and the first time for a
counting guard — the rule is the same either way.

### 12. The verify prompt named ids the spec does not have — `corridor-2026-10-22/12`

The anti-fabrication rule from `/09` told the role its criteria were "named by their own ids
(`AC-1`, `AC-2`, …)". The spec template's criteria are plain `- [ ] <text>` lines with no ids. The
role handled it correctly — it numbered the eight by position and all eight passed — so this is a
prompt asserting a spec shape that does not exist, the same class as `/05`.

## What the run says

- **The corridor works.** Every transition applied, the guards refused what they should and
  nothing they should not, and both tickets reached `done` with a green suite and a clean tree.
- **The guards caught six of the twelve defects as refusals with a diagnosis** — the budget
  overrun, the tool storm, the read sweep, the review overrun, the `run_command` failure loop —
  and each refusal named the cause. A refusal that says "budget exhausted" and nothing else
  would have cost the reader the whole dispatch's log.
- **The workflow's own checks caught two more** — the library surface contradiction and the
  missing artifact — with diagnoses precise enough to act on. The first implement attempt of
  each ticket stopped on a real problem in the spec, and the second attempt of ticket 04 stopped
  on a real problem in its own code.
- **The one defect the workflow could not catch** was the spec's paraphrased surface, and the
  implement role caught it only by refusing to proceed. That is the expensive way to find a
  one-token slip in prose.
- **The micro-suite found none of the twelve.** It measures whether a harness can land a one-line
  change. It cannot see the research role, the review role, the verify role, the CI gate, or the
  spec. **The micro-suite is a configuration check; the corridor is the product test, and only
  one of the two is a product test.**
- **A guard calibrated on a fixture is a guess with a test suite around it.** Five of the twelve
  defects were in the guards I had landed 90 minutes earlier, and neither was visible to the
  micro-suite. The budgets and the error detector were both sized from a micro-suite and a
  single ticket, and both were wrong against real work.

## Reproducing it

The target is rebuilt by `rebuild-target.sh` in this directory — greenfield Node 24 + Express 5 +
zod, the feature request, the `l3sf.sh` driver carrying the route, and opencode skill registration.
It is driven step by step; the per-step logs are in `logs/` (tickets 03 and 04), `run3/` (ticket
01) and `run5/` (this run's refine, implement, and both verify attempts), with that run's spec,
implementation, tests and the target's `git log` beside them. The engine's
own trace (`L3SF_TRACE_TOOL_LOOP=1`) carries each step's duration, model/tool split and token counts,
so the wall-clock columns above are recoverable from the logs. The first dispatch of run 3 ran
without the trace, which is why its two rows read "not traced".

**The rebuild script lives in this directory, not in `/tmp`.** The first two targets were wiped by
host restarts, and each time the script that built them was wiped with the target, so the run could
not be reproduced without rewriting it from memory. The measurement's inputs are part of the
measurement.

**One scaffold defect was ours, not L3SF's.** The rebuilt `package.json` ran the suite as
`node --test tests/`, which on Node 24 treats the directory as a module path and fails before
running anything; the second implement dispatch spent ten steps discovering that and working around
it. It is `node --test` now, in the script and in the target.

**The route is part of the result.** The 2026-10-20 sweep ran against `localhost:13305`, which
serves the same model id with **reasoning off**. This run used `lemonade:13305`, the route the
repository's own `.env` configures, with reasoning on. A run against a different serving
configuration is not a comparable run.

## Run 7: the opencode carrier against the native loop

Ticket `corridor-2026-10-22/25` adds a second carrier: `L3SF_HARNESS=opencode` runs triage through
`opencode run --agent l3sf-triage` against a per-dispatch project directory, with the role's tools
served by the role-scoped MCP bridge and the envelope submitted by `submit_envelope`. Both carriers
ran the same ticket (`01-static-assets`, `needs-triage`) on fresh rebuilds, same route
(`Lemonade (hserver)/Ornith-1.5-35B-A3B-GGUF-Q4_K_M`), same prompt, same tools.

| | Native (subgraph) | opencode carrier |
|---|---|---|
| Verdict | T02 `needs-triage` → `ready-to-spec` | T02 `needs-triage` → `ready-to-spec` |
| Dispatches | 1 | 2 (corrective after `body_quote`, defect 21) |
| Steps | 6 | 24 (16 + 8) |
| Fresh input tokens | 27,380 | 17,730 |
| Cache-read tokens | 0 | 281,964 |
| Total prompt tokens | 27,380 | 299,694 |
| Output tokens | 2,014 | 11,995 |
| Wall clock | 28.1 s | 180.4 s |

What the numbers say:

- **The carrier reaches the same verdict with the same tools and the same prompt.** That is the
  slice's acceptance criterion, and it holds.
- **It costs 11× the prompt volume and 6.4× the wall clock on this route.** The gap is not the
  envelope path: one successful carrier dispatch is 16 steps and ~209k prompt tokens against the
  native 6 steps and 27k. Code mode adds a large fixed system prompt, and each `execute` call
  carries the code plus the result back into context.
- **Half of the carrier's cost in this run was the corrective re-dispatch** (defect 21), which the
  native path paid on other runs too. Moving the `body_quote` check into `submit_envelope` removes
  that cost from the carrier, not the native path.
- **Prompt caching absorbs most of the re-sent volume** (282k of 300k tokens are cache reads), so
  the token bill is not 11× in money. The wall clock is the number that does not lie about the
  operator's time.

Both carriers also failed this same ticket on other attempts, both on `body_quote`. The defect is
model-side and carrier-independent; it is the largest single stability gap in triage today.

### Run 7b: the quote check moved into `submit_envelope` — `corridor-2026-10-22/26`

`lib/triage-quote.ts` now owns the region and the normalization, and `submit_envelope` runs the
check against the ticket before accepting a triage envelope. A miss is a tool result inside the
model's own loop, not a second dispatch. Three carrier runs on fresh rebuilds, same ticket and
route:

| Run | `BodyQuoteNotVerbatim` | Steps | Fresh input | Cache reads | Output | Wall | Dispatches |
|---|---|---|---|---|---|---|---|
| 1 | 0 | 8 | 5,416 | 81,106 | 4,087 | 61.7 s | 1 |
| 2 | 0 | 18 | 9,453 | 280,011 | 15,276 | 235.6 s | 1 |
| 3 | 1 | 11 | 11,670 | 115,944 | 8,007 | 120.2 s | 1 |

Run 3 is the one that exercised the fix. At step 9 the bridge answered:

    {"error": "BodyQuoteNotVerbatim", "message": "triage_analysis.body_quote (63 chars) is not
     present in the ticket at .../01-static-assets.md. Copy one full sentence from the ticket
     character-for-character and do not wrap it in quotation marks; then call submit_envelope
     again.", "path": "triage_analysis.body_quote", "quote_length": 63, ...}

The model re-quoted the same sentence without the wrapping `"` and the next call was accepted. T02
landed on `evt-dispatch-0001` — one dispatch, where run 7's equivalent took two (16 steps + 8
steps, 180 s). The correction cost one tool result instead of a dispatch.

What this run does not fix: **the carrier's step count is still the cost.** Across the three runs it
ranged 8–18 steps and 62–236 s for the same ticket and the same verdict, with no rejection in the
two slow runs. The quote check removed one whole class of re-dispatch; it did not make the carrier
as cheap as the native loop (run 7: 6 steps, 28 s).

### Run 8: the carrier was teaching the model the call shape — `corridor-2026-10-22/27`

The trace, not the model, named the waste. Every `execute` call records its code, so the wrong
shapes are visible:

    step 1  tools["l3sf"]["l3sf_read_file"]({...})       -> Unknown tool 'l3sf.l3sf_read_file'
    step 6  tools["l3sf"]["submit_envelope"]({ envelope }) -> 14 missing keys
    step 8  tools["l3sf"]["submit_envelope"]({ envelope }) -> 14 missing keys again
    step 7  search({ query: "submit_envelope" })        -> the model goes looking for the schema

Three causes, all in text L3SF writes:

1. The guidance listed the tools by their wire names (`l3sf_read_file`) and then said "run
   `tools["l3sf"].<tool>({...})`". The model read `<tool>` as the wire name and doubled the prefix.
2. It never said the envelope's fields go at the top level, so the model nested them.
3. It never listed the envelope's required fields or their enum values, so the model discovered
   them one rejection at a time — 3–4 of every 9–22 steps went to schema rejections naming a
   single missing key (`created_at`, `similarity_reason`, `recommended_action`).

Each was fixed in the guidance block, and the third reads the fields and enums out of the same Zod
schema the bridge validates with, so it cannot drift from the validator. Three carrier runs after
each fix, same ticket and route:

| Guidance | Steps | Wall | Schema rejections | Wrong call shape |
|---|---|---|---|---|
| before | 8 / 18 / 11 | 61.7 / 235.6 / 120.2 s | 3–4 per run | prefix doubled, envelope nested |
| call shape only | 17 / 9 / 22 | 122.9 / 65.9 / 262.1 s | 4 per run | none |
| call shape + schema fields and enums | **5 / 5 / 7** | **39.8 / 39.8 / 51.5 s** | **0** | none |

Native, same ticket: 6 steps, 27,380 prompt tokens, 28.1 s.

The carrier is now at or below the native step count for triage. What remains is a per-step cost,
not wasted steps: median prompt volume 47,804 tokens against native 27,380 (1.75×, from opencode's
base prompt plus the guidance and schema blocks) and median wall 39.8 s against 28.1 s (1.42×,
from a longer prompt and a slower step). Both are stable across three runs and independent of the
model's choices, which is what the two earlier runs could not say.

The exit rule written before this round — three runs at ≤12 steps and ≤60 s — was met: 5, 5 and 7
steps, 39.8, 39.8 and 51.5 s. The cutover continues in the planned order.

### Run 9: review on both carriers — `corridor-2026-10-22/28`

Review needs a ticket at `ready-for-review` with a real implementation commit, its T11 audit event
and an approved spec. Driving the pipeline to get there costs refine and implement on every attempt,
so `.scratch/qa-corridor-2026-10-22/seed-review-target.sh` rewinds the corridor's `done` target: the
audit keeps every event up to T13 and drops review, verify and merge, `Status:` goes back to
`ready-for-review`, and the git history keeps the implementation commit as HEAD.

**The native path failed twice before it reviewed anything.** That is the result, not a footnote:

| Native attempt | Outcome | Steps | Wall |
|---|---|---|---|
| 1 | `DISPATCH_FAILED`: `finish=length`, ~120 `write_todo` calls pending with no results | 10 | 153 s |
| 2 | `TOOL_LOOP_BUDGET_EXHAUSTED`, 12 failed `write_todo` calls, no envelope | 30 | 910 s |
| 3 (after the fix below) | T18 approved | 25 | 354.6 s |

Attempts 1 and 2 both drowned in `write_todo`: the model invented ids (`lib-ground-express`,
`ground-express`) and the store answered `No todo with id X`. The message named the failure and
nothing else, so the model retried the same id; nine to twelve steps went to it. `TodoNotFoundError`
now says the ids come from `action: "add"` and to use the id it returns (defect 22).

On the same seed, both carriers produced the same verdict:

| | Native | opencode carrier |
|---|---|---|
| Verdict | T18 approved, `reviewed_commit_sha` `1e5bb518` | T18 approved, `reviewed_commit_sha` `1e5bb518` |
| Findings | 3, none blocking | 3, none blocking |
| Steps | 25 | 22 |
| Fresh input tokens | 324,358 | 27,899 |
| Cache-read tokens | 0 | 526,465 |
| Total prompt tokens | 324,358 | 554,364 |
| Output tokens | 20,959 | 23,731 |
| Wall clock | 354.6 s | 391.0 s |
| Failed `write_todo` calls | 9 | 1 |

What this run says:

- **The carrier reached the same verdict on the same commit with fewer steps** (22 against 25). The
  native loop's input count is the whole conversation re-sent on every step; the carrier's is the
  uncached part of it, with 526k served from the provider's cache.
- **The wall gap is 1.10×, the smallest measured so far.** Review spends its steps on real work
  (diff, spec, library grounding), so the carrier's fixed prompt cost dilutes — the opposite of
  triage, whose native loop was already short.
- **The carrier dropped fewer tool errors**, because code mode gives the model one tool result per
  call and the corrected `write_todo` message lands as a single turn.

### 26. The carrier passed the role prompt's frontmatter to the CLI as a flag

The implement role's prompt file starts with a YAML frontmatter block, and it is the one role
prompt with no `## Phase-1 user prompt` section — so the carrier fell back to the whole prompt
text as the user turn, frontmatter included. The carrier passes that turn as a positional CLI
argument, and opencode's parser read the leading `---` as an option:

    Unrecognized flag: ---
    description: Implement Sub-agent for the Local LLM Software Factory — walks the simplest-first …

The dispatch died before the model ran, with zero steps and zero tool calls. Two fixes: the carrier
strips the role prompt's frontmatter from the agent body (the agent file carries its own
frontmatter, so the role's block was redundant), and the carrier passes `--` before the message so
a body that begins with a dash can never be read as an option.

### Run 12: implement on the carrier — `corridor-2026-10-22/31`

Implement is the heaviest role and the one that writes the tree and commits. The bridge grew the
three tools it could not serve: `edit_file` and `create_commit` through the same workspace seam the
in-process path uses, and `append_audit` through the engine's own ticket writer.

Seed: the corridor target driven to `ready-to-implement` (triage → refine → spec gate), then
copied, with the driver's own path change committed in each copy so both started from a clean tree.
Both carriers ran implement on identical copies, same route, same seed.

| | Native | opencode carrier |
|---|---|---|
| Verdict | T11 `ready-for-ci`, one commit | T11 `ready-for-ci`, one commit |
| Files | `src/server.ts` 40 lines, `tests/server.test.ts` 93 lines | `src/server.ts` 35 lines, `tests/server.test.ts` 127 lines |
| Steps | 66 | 52 |
| Fresh input tokens | 1,555,856 | 49,459 |
| Cache-read tokens | 0 | 2,940,330 |
| Total prompt tokens | 1,555,856 | 2,989,789 |
| Output tokens | 41,312 | 46,479 |
| Wall clock | 974.9 s | 846.2 s |

**The carrier is faster on the heaviest role, and it is not close to a tie.** 13% less wall clock
and 21% fewer steps, with the same verdict and an equivalent implementation. This inverts the
pattern of every earlier role, where the carrier cost 1.10× to 1.42× the native wall clock.

The reason is in the token columns. The native loop re-sends the whole conversation on every step:
1.56M fresh input tokens across 66 steps is about 23.6k tokens per step, and the implement role's
context is large (the spec, the ticket, the source it is writing). The carrier's prompt cache
absorbs that — 2.94M cache reads against 49k fresh input, a 60× difference in what the provider
actually had to process. The wall clock follows the model's work, not the bytes on the wire, so
the carrier's steps are cheaper as the context grows.

**The cost grows with the role's context, and the native path's cost grows faster.** Triage, whose
native loop was already short, cost the carrier 1.4×; review, 1.10×; verify, 1.12×; refine, 1.42×
with a nested dispatch; implement, 0.87×. The roles that do the most reading and writing are the
ones the carrier wins on.

Two native attempts were refused by the T11 guard before the third landed: one left the driver's
own file out of the commit, and one committed only the ticket file when a previous attempt's
implementation commit was still in the tree. Both refusals were correct — the commit is the
ticket's exact-commit pin, and a commit that does not carry the implementation makes the
verification describe a tree the commit cannot reproduce.

### 22. `write_todo` told the model what failed and not what to do

`TodoNotFoundError` said `No todo with id lib-ground-express.` The model had invented the id, the
store had never seen it, and the message carried no remedy. Two review runs burned their step
budget retrying ids that never existed — 12 failed calls in one, 9 in the other. The message now
names the contract: ids are generated by `action: "add"`, use the id it returns. Tool errors are
prompts too, and this one was teaching the wrong lesson.

### 23. The bridge advertised `run_tests` but had no body for it

The verify role's toolset names `run_tests`, `run_typecheck` and `run_command`, and the role-scoped
bridge advertised all three. The bridge had no implementation for any of them, so every call
answered `RoleToolNotWired`:

    run_tests { command: "node --test" } -> RoleToolNotWired (no body for this tool in this bridge build)

The verify role did the only correct thing with that: it recorded every acceptance criterion as
`blocked` with the reason, `result: "blocked"`, and proposed the human-decision transition. The
verdict was right and the answer was wrong — the tools existed and worked, in the in-process
catalog, the whole time. The three bodies now live in `lib/engine/seams/tools.ts` as
`runCommandTool`, `runTestsTool` and `runTypecheckTool`, and both the in-process catalog and the
bridge call them, so the allowlist rules cannot drift between the two paths.

### 24. The carrier's guidance did not say how to call `run_command`

The verify prompt does: one binary name in `command`, every flag in `args`. The carrier's guidance
block did not, and the corridor had already recorded three calls that passed a whole command line
as the binary (`{"command":"uname -s"}`). The block now carries the shape and the failure beside it
for every role whose toolset includes `run_command`.

### Run 10: verify on both carriers — `corridor-2026-10-22/29`

Verify needs a ticket at `ready-for-verify` with a real implementation, an approved spec and the
audit trail behind them, so this seed was produced by the pipeline itself rather than by a rewind.
The native path built it, and the build is part of the result:

| Step | Transition | Outcome |
|---|---|---|
| refine | T06 | spec v1, AC v1, `spec-awaiting-human` |
| human gate | T08 | `approve_refinement` (spec v1, AC v1) |
| implement | T11 | `7821978` — Express server, static serving, traversal containment |
| CI | T13 | green |
| review | **T19** | blocked: the implement role deferred the spec's error-handling requirement |
| human gate | T24 | `iterate` |
| implement | T11 | `431afbf` — the JSON 500 handler, no stack-trace leak |
| CI | T13 | green |
| review | T18 | approved → `ready-for-verify` |

The first implement attempt hit the wall-clock budget: 1840 s of its 1800 s across 62 steps, one
step short of finishing. The operator override `L3SF_TOOL_LOOP_BUDGET_MS_IMPLEMENT=3600000` (the
documented escape hatch for exactly this) let the second attempt land. That the implement role needs
a 62-step, 30-minute budget to write one file is a fact about the implement role, not about the
carrier, and it is why implement cuts over last.

The first carrier verify run on this seed is the run that found defect 23: all seven criteria came
back `blocked` because the bridge had no body for the command tools. After the fix, both carriers on
the identical seed:

| | Native | opencode carrier |
|---|---|---|
| Verdict | T20 `passed`, commit `431afbf2` | T20 `passed`, commit `431afbf2` |
| Criteria | AC-1..AC-7 all passed | AC-1..AC-7 all passed |
| Environment | node v24.21.0, npm 11.19.0, lock hash | node v24.21.0, npm 11.19.0, lock hash |
| Steps | 18 | 26 |
| Fresh input tokens | 245,299 | 34,241 |
| Cache-read tokens | 0 | 610,669 |
| Total prompt tokens | 245,299 | 644,910 |
| Output tokens | 12,311 | 12,545 |
| Wall clock | 193.3 s | 216.0 s |

Both read the same environment, ran the same commands, judged the same seven criteria the same way
and proposed the same transition. The carrier's wall clock is 1.12× the native one, in line with
review's 1.10×, and its step count is higher (26 against 18) because each code-mode call carries
its result back into the context on the next step.

### 25. The carrier's guidance was still one step short of the call

Refine on the carrier opened with `tools.l3sf.read_file` — the server key used as a tool name — and
the harness answered `Unknown tool 'l3sf.read_file'`. The guidance block names every tool's exact
path (`l3sf_read_file` → `tools.l3sf.read_file({ ... })`), and the model still wrote the server key as
the tool. One step out of 18, and the same mistake the review run made before the mapping list
existed, so it is a residual of the model's first guess rather than a gap in the instructions.

### Run 11: refine on the carrier, with the research phase nested inside it — `corridor-2026-10-22/30`

Refine is the first role that writes (`spec.md`) and the first that calls another role
(`skill_run('l3sf-research')`). Both are things the bridge could not do: it had no mutating tool and
no role-calling tool. The bridge now serves `write_file` and `apply_patch` through the same
workspace seam the in-process path uses, and `skill_run` runs the research role as a nested carrier
dispatch in the same workspace, returning the same `ResearchArtifact` the native path returns.

The research role has no envelope of its own — it produces a `ResearchArtifact` — so the bridge
gives it its own sink tool, `submit_research_artifact`, validated against `ResearchArtifactSchema`
inside the research agent's own loop, and wraps the artifact in the synthetic envelope the native
path produces. The envelope shape and its unwrapper now live in one module
(`lib/engine/research-artifact.ts`), used by both paths.

Seed: the corridor target driven to `ready-to-spec` by one triage dispatch, then copied. Both
carriers ran refine on identical copies.

| | Native (attempt 2) | Native (attempt 3) | opencode carrier |
|---|---|---|---|
| Verdict | T06 `spec-awaiting-human` | T06 `spec-awaiting-human` | T06 `spec-awaiting-human` |
| Spec | 18 elements, v1/v1 | 18 elements, v1/v1 | 18 elements, v1/v1 |
| Research dispatch | 5 steps | 7 steps | 10 steps (nested, carrier) |
| Refine dispatch | 11 steps | 14 steps | 18 steps |
| Total steps | 16 | 21 | 28 |
| Total prompt tokens | 131,543 | 192,498 | 474,598 (437k cached) |
| Output tokens | 19,247 | 17,227 | 26,342 |
| Wall clock | 285.2 s | 249.9 s | 405.4 s |

The carrier's wall clock includes the nested research dispatch, because the bridge blocks on it, so
the wall comparison is like for like. The prompt volume does not: the native path's research
dispatch runs inside the refine process and its tokens land in the same conversation, while the
carrier's nested dispatch carries its own system prompt, its own agent file and its own dispatch
directory.

**A nested dispatch doubles the carrier's fixed cost, and refine is the role that pays it.**
Refine's delta is 1.42× the wall clock and 2.5–3.6× the prompt volume, against review's 1.10× and
verify's 1.12×. Two opencode processes, two system prompts and two dispatch directories for one
ticket's spec is the price of the nested research phase, and it is a price the native path does not
pay.

The first native attempt on this seed was refused by the engine's spec guard: the spec it wrote
lacked `problem_statement`, `non_functional_requirements` and `testing_strategy`. The guard is
right, and it is the same guard that would have caught the carrier's spec had it been short.
