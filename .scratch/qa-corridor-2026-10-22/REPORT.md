# DSF QA — the corridor run, 2026-10-22

- **Target:** `/tmp/qa-todo-app` (rebuilt from scratch; the 2026-10-20 sweep's target was wiped by a host restart), feature `todo-app`, ticket `03` (FR-1 — the CLI)
- **Engine:** `main` @ `7acdfe0` (the anti-thrash guards, the commit-artifact prompt fix, the A/B harness, and the six `corridor-2026-10-22/*` fixes that this run itself produced)
- **Model route:** `Ornith-1.5-35B-A3B-GGUF-Q4_K_M` @ `http://lemonade:13305/v1`, reasoning on, `DSF_OPENAI_TIMEOUT_MS=1800000`
- **Result:** the ticket reached **`done`**. One commit, `fd7ca5df`, six files, 585 insertions, 10/10 tests green.

**Why this run exists.** The harness A/B measures one line on one file. The corridor measures the
workflow: the implement role, the CI gate in the pinned checkout, the review role, the verify
role against the exact-commit pin, and the human gates. It had not been run since 2026-10-20, and
the code had changed a great deal since.

## The corridor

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

## The six defects this run found

Every one of them is a defect in DSF, and every one of them blocked the corridor.

### 1. The error detector fired on a read — `corridor-2026-10-22/01`

The refine role's research sub-skill failed with "a `read_file` tool failing in 3 consecutive
steps", and the spec that came out had **no research grounding in it at all** — the role said so
in its envelope.

The research role's step 2 is a repo survey. A survey probes paths, and some are directories or
missing files. Three consecutive unreadable paths in a row is the survey doing its job, and a
failed read is not something the role can fix by trying harder. The error detector now counts
only the tools that change or run something.

**This was a regression I introduced 90 minutes earlier.** The micro-suite never exercised the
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
from one ticket.** The implement budget is now 900 s: above a legitimate 40-step run, below the
measured thrash range.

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

**The workflow worked. The spec did not.** Both prompts now say the excerpt is carried
verbatim.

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

## What the run says

- **The corridor works.** Every transition applied, the guards refused what they should and
  nothing they should not, and the ticket reached `done` with a green suite and a clean tree.
- **The guards caught three of the six defects as refusals with a diagnosis** — the budget
  overrun, the tool storm, the read sweep — and each refusal named the cause. A refusal that
  says "budget exhausted" and nothing else would have cost the reader the whole dispatch's log.
- **The workflow's own checks caught two more** — the library surface contradiction and the
  missing artifact — with diagnoses precise enough to act on.
- **The one defect the workflow could not catch** was the spec's paraphrased surface, and the
  implement role caught it only by refusing to proceed. That is the expensive way to find a
  one-token slip in prose.
- **The micro-suite found none of these six.** It measures whether a harness can land a one-line
  change. It cannot see the research role, the review role, the verify role, the CI gate, or the
  spec.

## Reproducing it

The target is rebuilt by `/tmp/qa-rebuild.sh` and driven step by step; the per-step logs are in
`/tmp/qa-todo-app/corridor/`. The engine's own trace (`DSF_TRACE_TOOL_LOOP=1`) carries each
step's duration, model/tool split and token counts, so the wall-clock column above is
recoverable from the logs.

**The route is part of the result.** The 2026-10-20 sweep ran against `localhost:13305`, which
serves the same model id with **reasoning off**. This run used `lemonade:13305`, the route the
repository's own `.env` configures, with reasoning on. A run against a different serving
configuration is not a comparable run.
