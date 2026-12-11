# CI (l3sf-ci)

**Role:** Inline CI via `lib/ci-runner.ts` + `lib/ci-classification.ts`. Runs at `ready-for-ci`, produces `ci_analysis` (agent `l3sf-orchestrator`). Deterministic — a StateGraph, not a ToolLoopAgent: no model call, no tool loop.

**Audit actor:** `l3sf-orchestrator` per ADR-0008 (CI is an engine-shell concern, not a Sub-agent's output).

## Recipe

`ciStepsFromPackage` derives the recipe from `package.json` `scripts` (install → typecheck → lint → test → build, each only if declared). `runCi` runs every step sequentially; `stopOnError` is opt-in. The classifier reads the first failing step's `kind`, with unconditional `infrastructure` exceptions for unspawned commands, exit 127, the `ENV_CLASS_PATTERNS` set, and the `flakeDetected` opt.

| Classifier output | Transition | Target state | Why |
|---|---|---|---|
| (all steps pass) | T13 | `ready-for-review` | Validation succeeded for the current commit. |
| `implementation` / `test` / `static-analysis` | T14 | `ready-to-implement` | Reproducible failure; an in-scope Implement pass can fix it. |
| `infrastructure` / `dependency` / `flaky/indeterminate` | T15 → `blocked`; T16 → `awaiting-human-decision` | `awaiting-human-decision` | No in-scope implementation pass can recover. Current scope routes to `awaiting-human-decision` (T16) as the substitute for the `blocked` transition (ADR-0005). |
| `security/compliance` | T16 | `awaiting-human-decision` | A human must decide. |

A `static-analysis` step failing with a missing-`@types` or missing-`node_modules` pattern is reclassified to `infrastructure` (routes T16); the pattern set lives in `lib/ci-classification.ts`.

The seven classification buckets (`implementation`, `test`, `static-analysis`, `security/compliance`, `infrastructure`, `dependency`, `flaky/indeterminate`) are the source of truth in `lib/ci-classification.ts` › `CI_FAILURE_CLASSIFICATIONS`; the four-route table is their projection onto transitions. Missing steps are omitted from the recipe by the orchestrator before `runCi` is called — CI is a black box that runs what it is given.

## Artifacts

Every CI run writes two `output_artifacts` to `<artifactDir>/`, recorded on the envelope with `content_sha256`:

- `test-report` — test steps + run summary (ticket, step counts, per-step exit/stdout/stderr).
- `build-log` — every step, including install, typecheck, lint, build.

## Non-goals

- **No LLM involvement.** The `run`/`classify`/`emit` nodes call `runCi`, `recommendCiAnalysis`, and the envelope builder respectively. No model call, so the spec-trust boundary, untrusted-diff handling, and secret detection that a human-driven gate requires are out of scope.
- **No command timeout.** `runShellCommand` spawns `/bin/sh -c <command>` and waits for the `close` event. A hung or interactive step is not bounded — a future ticket must add a per-step cap (target: 10 minutes, mirroring the upstream `factory-ci-gate.md` convention).
- **No untrusted-diff policy.** The recipe trusts the in-repo `package.json` scripts unconditionally; an untrusted PR that injects a malicious `npm` script will run. Not addressed in current scope.
- **No file mutation.** `lib/ci-runner.ts` reads nothing from disk and writes only inside `artifactDir`. The CI pass cannot "fix" failing tests by reformatting or by committing — that is a deliberate non-goal. Equivalent to the upstream "do not modify files only to make formatting pass" rule.
- **No `NOT_AVAILABLE` / `NOT_APPLICABLE` status at the per-step level.** The recipe is what it is; missing steps simply do not run. The orchestrator is responsible for assembling a recipe that matches the project.
- **No secret detection.** CI runs the project's own scripts; secret scanning of the diff or `git log -p` is the review/verify stage's concern, not CI's.
- **No change-scope or spec-conformance check.** The diff is what `git log -p` shows, and diff-vs-spec analysis lives in `l3sf-review` and `l3sf-verify`. CI is recipe execution only.
- **No batch feedback channel.** The `ci_analysis` envelope carries the routing decision and the raw step results. The qualitative feedback the upstream `factory-ci-gate.md` exposes (instruction clarity, workflow friction, etc.) has a slot on the envelope but nothing fills it — see G5.

## Gaps

G1. No per-step timeout — a hung step blocks the gate indefinitely. Upstream convention: 10-minute cap.
G2. No untrusted-diff policy — `ciStepsFromPackage` runs whatever the in-repo `package.json` declares.
G5. No qualitative feedback on the envelope. The envelope now carries an optional `feedback` block (`lib/engine/envelope_impl/schemas.ts`), but no role populates it: the CI narration node that was to write it was removed with the native role loop (`.scratch/corridor-2026-10-22/issues/32`), and CI makes no model call to narrate with.
G6. T15 is a `blocked` transition (activated in `ac63f71`). Current scope routes infrastructure/dependency/flake to `awaiting-human-decision` via T16 as the substitute for the `blocked` transition; ADR-0005 records the design.

## Pointer

Subgraph: `lib/engine/langgraph/subgraphs/ci.ts` (three nodes: `run` → `classify` → `emit`). The subgraph reads no prompt — CI makes no model call. `lib/engine/langgraph/prompts/l3sf-ci.md` holds the audit-trail narrative for a future narration node; the deterministic verdict does not depend on it.
Function API: `lib/ci-runner.ts` (`runCi`, `runShellCommand`, `ciStepsFromPackage`) and `lib/ci-classification.ts` (`classifyCiSteps`, `recommendCiAnalysis`, `validateCiAnalysis`, `ciFailureTransition`, `classificationFitsTransition`, `ENV_CLASS_PATTERNS`). Reach for the module, not this card.