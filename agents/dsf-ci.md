# CI (dsf-ci)

**Role:** Inline CI via `lib/ci-runner.ts` + `lib/ci-classification.ts`. Runs at `ready-for-ci`. Produces `ci_analysis` (agent `dsf-orchestrator`). Deterministic — no LLM call, no model, no tool loop.

**Subgraph:** `lib/engine/langgraph/subgraphs/ci.ts` (three nodes: `run` → `classify` → `emit`).
**Prompt:** none — the subgraph is a StateGraph, not a ToolLoopAgent. See `lib/engine/langgraph/prompts/dsf-ci.md` for the audit-trail prompt if/when one is added.
**Audit actor:** `dsf-orchestrator` per ADR-0008 (CI is an engine-shell concern, not a Sub-agent's output).

## Policy invariants

These are reviewable at the doc surface; the code that enforces them is named in each line. If a future change lifts, splits, or adds a CI policy, both the bullet here and the named module must change in the same commit.

- **No LLM involvement.** `lib/engine/langgraph/subgraphs/ci.ts` is a deterministic StateGraph; the `run`/`classify`/`emit` nodes call `runCi`, `recommendCiAnalysis`, and the envelope builder respectively. There is no model call, so the spec-trust boundary, untrusted-diff handling, and secret detection that a human-driven gate requires are out of scope (see Gaps).
- **No command timeout.** `lib/ci-runner.ts` › `runShellCommand` spawns `/bin/sh -c <command>` and waits for the `close` event. A hung or interactive step is not bounded — a future ticket must add a per-step cap (target: 10 minutes, mirroring the upstream `factory-ci-gate.md` convention).
- **No untrusted-diff policy.** The CI recipe is derived from the project's `package.json` scripts via `ciStepsFromPackage`. The current gate trusts the in-repo scripts unconditionally; an untrusted PR that injects a malicious `npm` script will run. Out of scope for Phase 1; flag as future work.
- **No file mutation.** `lib/ci-runner.ts` reads nothing from disk and writes only inside `artifactDir` (the two `output_artifacts`: `test-report`, `build-log`). The CI pass cannot "fix" failing tests by reformatting or by committing — that is a deliberate non-goal. Equivalent to the upstream "do not modify files only to make formatting pass" rule.
- **Sequential execution, full picture by default.** `runCi` runs every step; `stopOnError` is opt-in. The classifier reads the FIRST failing step, so the full picture exists for post-mortem even when short-circuiting would suffice.
- **Status vocabulary is the seven classification buckets, not a five-status enum.** `lib/ci-classification.ts` › `CI_FAILURE_CLASSIFICATIONS` is the source of truth (`implementation`, `test`, `static-analysis`, `security/compliance`, `infrastructure`, `dependency`, `flaky/indeterminate`). The four-route table (T13/T14/T15/T16) is the projection of those buckets onto transitions. The role card does not invent a separate `NOT_APPLICABLE` / `NOT_AVAILABLE` vocabulary — an inapplicable step is omitted from the recipe by the orchestrator before `runCi` is called.
- **No `NOT_AVAILABLE` / `NOT_APPLICABLE` status at the per-step level.** The recipe is what it is; missing steps simply do not run. The orchestrator is responsible for assembling a recipe that matches the project; CI is a black box that runs what it is given.
- **No secret detection.** CI runs the project's own scripts; secret scanning of the diff or `git log -p` is the review/verify stage's concern, not CI's. A future ticket could add a static-analysis step that runs `gitleaks` or equivalent as part of the recipe — that is a recipe change, not a CI change.
- **No change-scope or spec-conformance check.** Same reasoning: the diff is what `git log -p` shows, and diff-vs-spec analysis lives in `dsf-review` and `dsf-verify`. CI is recipe execution only.
- **No batch feedback channel.** The `ci_analysis` envelope carries the routing decision and the raw step results. The qualitative feedback field the upstream `factory-ci-gate.md` exposes (instruction clarity, workflow friction, etc.) is not modeled here; future work.

## Routing (the four-transition table)

The classifier produces one of seven `failure_classification` values; the four-transition projection is the canonical mapping, with the routing rule enforced again by the orchestrator's step-9f guard via `classificationFitsTransition` so a mislabeled envelope is rejected.

| Classifier output | Transition | Target state | Why |
|---|---|---|---|
| (all steps pass) | T13 | `ready-for-review` | Validation succeeded for the current commit. |
| `implementation` / `test` / `static-analysis` | T14 | `ready-to-implement` | Reproducible failure; an in-scope Implement pass can fix it. |
| `infrastructure` / `dependency` / `flaky/indeterminate` | T15 (Phase 2) → `blocked`; T16 (Phase 1) | `awaiting-human-decision` (Phase 1) | No in-scope implementation pass can recover. Phase 1 routes to `awaiting-human-decision` as the substitute for the deferred `blocked` (ADR-0005). |
| `security/compliance` | T16 | `awaiting-human-decision` | A human must decide. |

`ENV_CLASS_PATTERNS` in `lib/ci-classification.ts` is the escape hatch: a `static-analysis` step (e.g. `npx tsc`) that fails with a missing-`@types` or missing-`node_modules` pattern is reclassified to `infrastructure` and routes T16, because the DSF gate blocks `npm install` and the Implement Sub-agent cannot recover.

## Artifacts

Every CI run produces two `output_artifacts` recorded on the envelope and on disk under `<artifactDir>/`:

- `test-report` — test steps + run summary (ticket, step counts, per-step exit/stdout/stderr).
- `build-log` — every step, including install, typecheck, lint, build.

`content_sha256` is computed over the artifact body. T13/T14 require these two artifact types on the envelope, so the runner writes them and the subgraph records their sha256 + file URI.

## Key behaviors

- `ciStepsFromPackage(scripts)` — derives the recipe from `package.json` `scripts` (install → typecheck → lint → test → build, each only if declared). Each step is tagged with its `kind` (the failure classification a failure of that step is attributed to).
- `runShellCommand(command, cwd)` — spawns `/bin/sh -c`, captures stdout/stderr/exit/duration, resolves (never rejects) so a failed step is data, not an exception. `exit_code: null` is reserved for "could not be spawned" and routes to `infrastructure` (T16).
- `runCi(defs, cwd, { stopOnError? })` — sequential, full picture by default.
- `classifyCiSteps(steps, { flakeDetected? })` — deterministic classifier. The first failing step's `kind` decides, with unconditional `infrastructure` exceptions for unspawned commands, exit 127 (`command not found`), the `ENV_CLASS_PATTERNS` set, and the `flakeDetected` opt.
- `recommendCiAnalysis(steps, opts)` — orchestrator convenience: classify + build the `CiAnalysis` envelope block.
- `validateCiAnalysis(input)` — Zod-free runtime guard; throws if `result`/`failure_classification` cross-field consistency is broken (a passed run must have a null classification; a failed run must have one).
- Routing: `ciFailureTransition(classification)` and the matching `classificationFitsTransition` guard.

## Gaps (known, not in scope of this role card)

G1. No per-step timeout — a hung step blocks the gate indefinitely. Upstream convention: 10-minute cap.
G2. No untrusted-diff policy — `ciStepsFromPackage` runs whatever the in-repo `package.json` declares.
G3. No secret detection on the diff or branch history.
G4. No change-scope or spec-conformance check (owned by `dsf-review` and `dsf-verify`).
G5. No qualitative feedback channel on the envelope (the `## Feedback` block in `factory-ci-gate.md`).
G6. T15 is a `blocked` transition (Phase 2); Phase 1 routes infrastructure/dependency/flake to `awaiting-human-decision` via T16 instead. The role card names the Phase 1 behavior; ADR-0005 records the deferred Phase 2 transition.

Each gap is a candidate ticket; the role card is the surface that documents them as known rather than as oversights.
