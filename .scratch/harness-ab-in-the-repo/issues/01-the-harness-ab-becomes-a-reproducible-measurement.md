# The harness A/B becomes a reproducible measurement

**Status:** done

**Source:** `/home/jnolasco/.opencode/plan/harness-migration-plan.md` (§10) and `harness-evaluation-opencode.md`

**Blocked by:** None

**What to build:** The harness A/B moves out of a scratch directory and into the repository, with the four confounds that made the original measurement wrong fixed, and with the provenance of every run recorded in its output.

**Live evidence (2026-10-21 to 2026-10-22):** the measurement that motivated the harness-migration plan was confounded four ways, and three of the four were defects in the measuring harness rather than in the thing measured.

1. **The route.** The A/B ran against `localhost:13305`, which serves the same model id at the same quantization as `lemonade:13305` and differs in `--reasoning on --reasoning-budget 8192`. The repository's `.env` configures the other one. The 0-of-8 harness and the 9-of-9 harness are the same code on two different model configurations.
2. **The outcome.** The harness scored a run as a success when `npm test` was green, which does not require a commit.
3. **opencode's own detector.** `doom_loop` is a **permission**, not a setting. DSF's `setup.ts` enables it through `OPENCODE_PERMISSION`; the harness called `opencode run` directly and never enabled it, so every opencode arm ran with opencode's repeated-failure detection switched off. Arm C's one failure was thirty-six identical `echo hi` calls, and arm A1's failure was sixteen consecutive `git rev-parse HEAD` calls — both exactly what `doom_loop` exists to catch, and both caught by nothing.
4. **The shell allowlist.** The harness gave opencode `node`/`npm`/`git` only. DSF's policy gate leaves the shell **unrestricted** when a ticket carries no `allowCommands` directive, and that is the default — `allowCommands` appears nowhere in the role prompts, the skills, or the agent docs. The model's response to a shell it cannot list the directory with was to give up before it committed.

**Root shape:** a measurement that cannot be reproduced is an anecdote, and this one looked like a verdict. It produced a plan to rewrite 2,913 lines of working harness code.

**Acceptance criteria:**

1. The harness lives in the repository, not in a scratch directory, and its protocol is documented under `docs/agents/`.
2. The route is a required argument and appears in every line of output, next to the engine commit.
3. Every arm is scored on the same criterion: a commit landed, the suite is green, and the source in the tree matches the commit.
4. The opencode arms enable `doom_loop`, and the shell permission matches DSF's default.
5. The opencode arms' agent prompts are GENERATED from DSF's own role prompt, so the A1 arm is DSF's prompt and not a hand-edited approximation. The mapping is mechanical except for the sentences that state a renamed tool's semantics, and those are adapted explicitly.
6. A test asserts the generator's contract: no DSF tool name survives in a generated prompt, the semantic adaptations are not dead code, and the permission block carries `doom_loop: allow` and `shell: allow`.
7. A test asserts the outcome classifier: a run that never committed is not a landed implementation, whatever the suite says.
8. The scripts are type-checked. `scripts/**/*.ts` is in the tsconfig's include list.
9. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- **The harness measures one task.** The micro-suite is a one-line change on a one-file repository. It discriminates between configurations; it does not measure the workflow. The corridor suite — the three reference tickets through the full corridor — is still unrun, and it is the only thing that measures the product.
- **The arms are not the product.** A failure in an arm's harness is a failure of the arm, not of DSF. The harness was wrong four times before it was right, and each of the four was found by reading a trace rather than by a run failing.
- **The script assumes a git target with a seed commit.** A target that is not a git repository, or that has no commit to reset to, is not supported.

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
