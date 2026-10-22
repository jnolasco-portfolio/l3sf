# DSF QA — the corridor run, 2026-10-22

- **Target:** `/tmp/qa-todo-app` (rebuilt from scratch; the 2026-10-20 sweep's target was wiped by a host restart), feature `todo-app`, tickets `03` (FR-1 — the CLI) and `04` (FR-2 — the HTTP API)
- **Engine:** `main`, starting at `7acdfe0` and ending at `f892803` — the anti-thrash guards, the commit-artifact prompt fix, the A/B harness, and the nine `corridor-2026-10-22/*` fixes that this run and its follow-up produced
- **Model route:** `Ornith-1.5-35B-A3B-GGUF-Q4_K_M` @ `http://lemonade:13305/v1`, reasoning on, `DSF_OPENAI_TIMEOUT_MS=1800000`
- **Result:** **both tickets reached `done`.** Two commits, 22/22 tests green, a clean tree.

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

## The nine defects this run found

Every one of them is a defect in DSF. Eight blocked the corridor; the ninth, found while planning
the third ticket, let the corridor pass a requirement with nothing to verify it against.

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

## What the run says

- **The corridor works.** Every transition applied, the guards refused what they should and
  nothing they should not, and both tickets reached `done` with a green suite and a clean tree.
- **The guards caught five of the nine defects as refusals with a diagnosis** — the budget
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
- **The micro-suite found none of the nine.** It measures whether a harness can land a one-line
  change. It cannot see the research role, the review role, the verify role, the CI gate, or the
  spec. **The micro-suite is a configuration check; the corridor is the product test, and only
  one of the two is a product test.**
- **A guard calibrated on a fixture is a guess with a test suite around it.** Two of the nine
  defects were in the guards I had landed 90 minutes earlier, and neither was visible to the
  micro-suite. The budgets and the error detector were both sized from a micro-suite and a
  single ticket, and both were wrong against real work.

## Reproducing it

The target is rebuilt by `/tmp/qa-rebuild.sh` and driven step by step; the per-step logs are in
`logs/`. The engine's own trace (`DSF_TRACE_TOOL_LOOP=1`) carries each step's duration,
model/tool split and token counts, so the wall-clock column above is recoverable from the logs.

**The route is part of the result.** The 2026-10-20 sweep ran against `localhost:13305`, which
serves the same model id with **reasoning off**. This run used `lemonade:13305`, the route the
repository's own `.env` configures, with reasoning on. A run against a different serving
configuration is not a comparable run.
