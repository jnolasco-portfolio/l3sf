# 06: Implement Sub-agent

**What to build:** A `ready-to-implement` ticket (with an approved spec) is dispatched to the Implement Sub-agent, which writes code, tests, and a single commit per the approved specification. The Orchestrator then runs CI inline (static checks + tests via `bash`) and transitions the ticket to `ready-for-review` on success, or back to `ready-to-implement` on failure (with the failure classified as implementation, test, static-analysis, infrastructure, dependency, or flaky).

**Blocked by:** 03 (testable with stub Triage + Refine)

**Status:** ready-for-agent

- [x] `agents/dsf-implement.md` exists with prompt + tool allowlist (`read`, `write`, `edit`, `bash`, `glob`, `grep` — full edit access)
- [x] `skills/implement/SKILL.md` exists, distilled from matt-pocock's `implement` / `tdd` skills, adapted to also emit the implementation commit and known-limitations report
- [x] Orchestrator dispatches to Implement on `ready-to-implement` tickets
- [x] Implement follows only the approved specification and applicable ADRs (no unrelated refactoring)
- [x] Implement writes tests (test-first discipline per the skill) and reports the resulting commit SHA
- [x] Implement does not proceed if it detects a needed scope change; it returns `agent_result.status: human_decision_required` instead
- [x] Implement records known limitations and unresolved risks in its `agent_result.reason`
- [x] Orchestrator runs CI inline after Implement reports done: static checks + automated tests via `bash`
- [x] CI failures are classified into one of: implementation, test, static-analysis, security/compliance, infrastructure, dependency, flaky/indeterminate
- [x] On CI pass → `ready-for-review`; on reproducible implementation or test failure → `ready-to-implement` with the classification in `## Audit`; on infrastructure/policy failure → `awaiting-human-decision` (per Phase 1 scope, since `blocked` is Phase 2)
- [x] Demo: ticket at `ready-to-implement` → code committed → CI passes inline → `ready-for-review` with full audit chain

## Implementation summary

- `lib/implement-analysis.ts` — the `ImplementAnalysis` schema (`commit_sha`, `spec_version`, `acceptance_criteria_version`, `files_changed`, `tests_added`, `known_limitations`, `scope_change`, `scope_change_reason`), `isGitSha`, `buildImplementAnalysis`, and `validateImplementAnalysis` which enforces the commit-vs-scope-change split (a T11 commit analysis never carries a scope-change reason; a T12 scope-change analysis never claims a commit SHA).
- `lib/ci-classification.ts` — the seven-value classification taxonomy (`CI_FAILURE_CLASSIFICATIONS`), the routing split (`CI_RETRY_CLASSIFICATIONS` → T14 / `CI_HUMAN_CLASSIFICATIONS` → T16), the deterministic `classifyCiSteps` (first failing step's `kind` decides; unspawnable/exit-127 commands are always `infrastructure`), `ciFailureTransition`, `classificationFitsTransition`, and the `CiAnalysis` envelope (`validateCiAnalysis` / `buildCiAnalysis` / `recommendCiAnalysis`).
- `lib/ci-runner.ts` — the inline CI runner: `runShellCommand` via `/bin/sh -c` (mt exit-code capture, null on spawn failure), `runCiStep`/`runCi` (sequential with optional `stopOnError`), `ciStepsFromPackage` (install→typecheck→test→build recipe), `sha256hex`, and `writeCiArtifacts` which persists `test-report`+`build-log` artifacts for T13/T14 evidence.
- `lib/agent-result.ts` — envelope extended with two required-null fields: `implement_analysis` (`ImplementAnalysis | null`) and `ci_analysis` (`CiAnalysis | null`), validated on the wire (absent → `null`).
- `lib/orchestrator-decide.ts` — two new guard blocks. Step 9e (T11/T12): T11 requires a populated `implement_analysis`, `scope_change: false`, a real commit SHA, and `status: "succeeded"`; T12 requires `scope_change: true`, `commit_sha: null`, a non-empty `scope_change_reason`, and `status: "human_decision_required"`. Step 9f (T13/T14/T16): T13 requires `ci_analysis.result: "passed"` + `status: "succeeded"`; T14/T16 require a failed result whose classification routes consistently (`classificationFitsTransition`) with the matching status. `transitionReason` binds `[commit: <sha>; spec <v>; acceptance criteria <v>]` on T11, `[scope_change: <reason>]` on T12, and `[ci_result: passed | ci_failure: <class>]` on T13/T14/T16 into the audit event.
- `lib/state-machine.ts` — T16's guard text updated to record the Phase 1 substitution: inline-CI infrastructure/policy failures (dependency, flaky/indeterminate, infrastructure) reuse T16 (`ready-for-ci` -> `awaiting-human-decision`) since the `blocked` transitions (T15/T22/T30) are deferred per ADR-0005.
- `agents/dsf-implement.md` — Implement Sub-agent prompt with tool allowlist (`read`, `glob`, `grep`, `write`, `edit`, `bash`), an explicit in-scope/test-first procedure, "commit exactly once", and a T12 stop-honestly rule for scope changes.
- `agents/dsf-orchestrator.md` — "On a request" steps 8–9 dispatch Implement on `ready-to-implement` and run CI inline on `ready-for-ci`; step 4 now documents the 9e/9f guards; the Sub-agent contracts section lists the two new envelope fields; a Sub-agent registry notes that sub-agents are not symlinked into `.opencode/agents/` (only the Orchestrator is).
- `skills/implement/SKILL.md` — distilled from matt-pocock's `implement` / `tdd`: read the approved scope, red→green→refactor one criterion at a time, verify before commit, land exactly one commit, report known limitations, and the T12 scope-change stop.
- Default inline CI recipe (Phase 1, ADR-0005): install → typecheck → test → build via `ciStepsFromPackage`; failures classified by `classifyCiSteps`.

## Test layout

- `tests/ci-classification.test.ts` — 29 tests: taxonomy values, retry/human partition, `ciFailureTransition`/`classificationFitsTransition` routing, `classifyCiSteps` (passed/empty/unspawned/exit-127/first-failing-kind/flake), and `CiAnalysis` validation/build/`recommendCiAnalysis`.
- `tests/ci-runner.test.ts` — 10 tests: exit-code/stdout/stderr capture, spawn failure → null exit, sequential `runCi`, `stopOnError`, recipe derivation, `sha256hex`, and `writeCiArtifacts` writing `build-log`+`test-report` with hashes.
- `tests/implement-analysis.test.ts` — 17 tests: `isGitSha`, commit-vs-scope-change validation matrix, builders.
- `tests/agent-result.test.ts` — extended with `implement_analysis`/`ci_analysis` accepted, absent→null, invalid rejected.
- `tests/orchestrator-decide.test.ts` — extended 45 → 61 tests: T11 accepted/audit-bindings/rejections (missing block, scope-change claim, missing SHA), T12 accepted/audit scope-change binding/rejections (commit claim, missing reason, wrong status), T13 failed-result rejection, T14 misclassified rejection, T16 accepted/audit classification binding/misrouting rejection, missing `ci_analysis` rejection.
- `tests/implement-transitions.test.ts` — 5 smoke tests: full chain `ready-to-implement → T11 ready-for-ci → real inline-CI run → T13 ready-for-review` with audit `[T11, T13]` and CI artifacts persisted; T12 scope-change → `awaiting-human-decision`; T14 reproducible test failure → back to `ready-to-implement` with `ci_failure: test` in the audit; T16 missing-tool infrastructure failure → `awaiting-human-decision`.

Total: 331 tests, all passing. Typecheck clean.
