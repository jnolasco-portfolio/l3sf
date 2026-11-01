# The harness A/B

**What it is:** a measurement that compares DSF's own harness against opencode carrying the
same protocol, on the same task, on the same model route.

**When it was run:** against the pre-carrier harness — the in-process LangGraph role loop that
ADR-0011 introduced and ADR-0030 retired. The `dsf` arm below is therefore a measurement of
the harness as it stood before the carrier cut-over, not of the harness that ships today. The
script and the confound table are kept because the method is reusable, not because the
numbers still describe the current harness.

**Why it is in the repository:** the measurement that motivated the harness-migration plan was
confounded four ways, and three of the four were defects in the measuring harness rather than
in the thing measured. A measurement that cannot be reproduced is an anecdote, and that one
looked like a verdict.

## The four confounds, and what this script does about each

| Confound | What went wrong | What this script does |
|---|---|---|
| The route | `lemonade:13305` and `localhost:13305` serve the same model id at the same quantization, and differ in `--reasoning on --reasoning-budget 8192`. The original A/B ran against the reasoning-off host — a configuration DSF does not use. | The route is a required argument and is printed in every line of output, next to the engine commit. |
| The outcome | "The suite is green" does not require a commit. A run that edits the tree and never commits scores green. | Every arm is scored on DSF's T11 criterion: a commit landed, the suite is green, and the source in the tree matches the commit. |
| opencode's own detector | `doom_loop` is a **permission**, not a setting. DSF's own `setup.ts` enables it through `OPENCODE_PERMISSION`. The original harness called `opencode run` directly, so every opencode arm ran with opencode's repeated-failure detection switched off. | The permission block in `harness-ab-agents.ts` sets `doom_loop: allow`. |
| The shell allowlist | The original harness gave opencode `node`/`npm`/`git` only. DSF's policy gate leaves the shell **unrestricted** when a ticket carries no `allowCommands` directive, which is the default. A model that cannot list the directory concludes the shell is unusable and gives up before it commits. | The permission block sets `shell: allow`, matching DSF's default. |

## The arms

| Arm | Harness | Protocol | Isolates |
|---|---|---|---|
| `dsf` | DSF's own dispatch | DSF's full | the baseline |
| `opencode` | opencode | minimal: read, red-green, commit, report | the floor |
| `opencode-protocol` | opencode | DSF's full protocol | the protocol's cost |
| `opencode-a1` | opencode | **DSF's own 24 KB prompt**, tool names mapped | the prompt's bulk |

Arm A1's prompt is **generated** from DSF's prompt by `harness-ab-agents.ts`, not hand-written.
The mapping is mechanical except for three sentences that state a renamed tool's semantics —
DSF's `run_command` has no shell and opencode's `shell` does; DSF's `create_commit` returns the
SHA and opencode's `shell` does not; DSF's `append_audit` writes through the engine's own
writer and opencode has no such tool. Those three are adapted explicitly and the rest of the
prompt is carried through byte-for-byte.

## Running it

```bash
# The target must be a git repository holding the task: a spec and a ticket
# under .scratch/<feature>/.
npx tsx scripts/harness-ab.ts \
  --target /path/to/target \
  --arm dsf \
  --runs 1,2,3 \
  --base <the commit to reset to> \
  --feature <slug> \
  --route lemonade:13305
```

Every run prints one line:

```
ARM=dsf RUN=1 RC=0 STEPS=9 WALL=31s ROUTE=lemonade:13305 ENGINE=f4bc01b LANDED=LANDED-GREEN TESTS=green ENGINE_VERDICT=T11 HEAD=c29526c
```

`ROUTE` and `ENGINE` are the provenance fields. A result that cannot be read together with the
configuration that produced it is not a result.

## Two traps this script already hit

**`PWD` is not `cwd`.** `spawnSync` with a `cwd` does not update `PWD` in the child's
environment, and opencode resolves its project root from `PWD`. Without setting it, opencode
looked in the CALLER's directory, found none of the target's agents, and refused with
"Agent not found" — while the same command run from a shell in the target worked. The script
sets `PWD` alongside `cwd`.

**The target's `.opencode/` may be tracked.** A target seeded with `git add -A` carries the
agent files in its seed commit, and `git reset --hard` restores them. The script writes the
arm's agent AFTER the reset, so the arm always runs the agent this script generated.

## The rules for any future arm

1. **One route per comparison.** Any arm re-run after a route change is re-run in full.
2. **One outcome criterion for every arm.** DSF's T11 criterion, not "the suite is green".
3. **`doom_loop` enabled.** An arm that does not enable it measures opencode with a hand tied.
4. **The shell permission matches DSF's default**, unless the ticket's `Policy:` directive says
   otherwise.
5. **The score is not the only record.** The per-run logs are kept, and the trace is read. Three
   of the four confounds above were found by reading traces, not by a run failing.

## What it found

The corrected measurement, route `lemonade:13305`, reasoning on:

| Arm | Runs | Landed a green commit | Wall clock |
|---|---|---|---|
| A — DSF's own harness | 9 | **9** | 28-70 s |
| A1 — opencode, DSF's own prompt | 3 | **3** | 94-310 s |
| B — opencode, minimal | 3 | **3** | 15-23 s |
| C — opencode, DSF's protocol | 3 | **3** | 53-108 s |

DSF's own harness is the fastest arm that carries DSF's protocol. The harness-migration plan
was withdrawn on this basis. See `/home/jnolasco/.opencode/plan/harness-evaluation-opencode.md`.
