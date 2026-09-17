# 08: Verify Sub-agent

**What to build:** A `ready-for-verify` ticket is dispatched to the Verify Sub-agent, which validates every acceptance criterion against the exact reviewed commit, runs required end-to-end or behavioral checks, captures commands + environment + dependency lock hash, and produces reproducible proof artifacts. The Orchestrator transitions the ticket to `awaiting-human-decision` if all criteria pass (with the verification artifact recorded), or back to `ready-to-implement` if any criterion fails.

**Blocked by:** 03 (testable with stub prior Sub-agents)

**Status:** ready-for-agent

- [x] `agents/dsf-verify.md` exists with prompt + tool allowlist (`read`, `bash`, `glob`, `grep` — no `edit`; can execute verification commands but cannot mutate source)
- [x] `skills/verify/SKILL.md` exists, distilled from matt-pocock's `implement-spec` / `api-testing` skills, adapted to emit the `verification` schema
- [x] Orchestrator dispatches to Verify on `ready-for-verify` tickets
- [x] Verify validates against the exact reviewed commit (not a re-derived commit)
- [x] Verify runs every acceptance criterion individually and records per-criterion status (`passed | failed | not_run | blocked`) with evidence refs
- [x] Verify captures `commands_run[]` and `environment` (operating_system, runtime_versions, dependency_lock_hash)
- [x] Verify emits a `verification` block: `commit_sha`, `acceptance_criteria_results[]`, `commands_run[]`, `environment`, `result` (`passed | failed | blocked`)
- [x] Verify distinguishes product failures from environment failures
- [x] Verification cannot pass if any required acceptance criterion is failed, unverified, or blocked
- [x] On all criteria pass → `awaiting-human-decision` with the verification artifact recorded
- [x] On any criterion failure → `ready-to-implement` with the failing criteria listed in `## Audit`
- [x] Demo: ticket at `ready-for-verify` → all criteria pass → `awaiting-human-decision` with full verification block in `## Audit`

## Implementation summary

- `lib/verify-analysis.ts` — the `VerificationAnalysis` schema: `commit_sha`, `acceptance_criteria_results[]` (per-criterion `criterion_id`, `status` (`passed | failed | not_run | blocked`), `evidence_refs[]`, `notes`), `commands_run[]`, `environment` (`operating_system`, `runtime_versions`, `dependency_lock_hash`), and `result` (`passed | failed | blocked`). `validateVerificationAnalysis` enforces the ticket-08 split: `passed` → every criterion passed, `failed` → at least one criterion failed, `blocked` → no failed criterion and at least one `not_run`/`blocked`. Criterion/audit helpers: `hasCriterionStatus`, `allCriteriaPassed`, `failingCriteria`, `unverifiedCriteria`, `formatFailingCriteria`, `formatUnverifiedCriteria`, `formatAcceptanceCriteriaSummary`, `sameCommit` (case-insensitive, unambiguous-prefix commit equality), and `implementationCommitFromAudit` — the anchored regex reads the exact implementation commit from the last T11 audit event's trailing `[commit: <sha>; spec …]` binding, so prose that merely mentions a commit-shaped string cannot hijack the exact-reviewed-commit pin.
- `lib/agent-result.ts` — envelope extended with the required-null field `verification_analysis` (`VerificationAnalysis | null`), validated on the wire (absent → `null`).
- `lib/orchestrator-decide.ts` — the step-4 re-pin now resolves the T20/T23 ID symmetrically from `verification_analysis.result` (`blocked` → T23, otherwise T20) so routing never depends on array order, and the new step-9h guard block (T20/T21/T23): all three require a populated `verification_analysis` with a SHA-shaped `commit_sha` that equals the audit-trail T11 commit (`sameCommit` — case-insensitive, prefix-tolerant); T20 requires `result: "passed"`, every criterion passed, and `status: "succeeded"`; T21 requires `result: "failed"`, at least one failed criterion, and `status: "failed"`; T23 requires `result: "blocked"`, no failed criterion, at least one `not_run`/`blocked` criterion, and `status: "human_decision_required"`. `transitionReason` binds the verification verdict into the audit event — on T20 the full per-criterion summary plus `commands_run[]` and the environment/lock hash, on T21 every failing criterion, on T23 every unverified criterion — so `## Audit` carries the per-criterion outcome itself.
- `lib/state-machine.ts` — T23's guard text documents the Phase 1 substitution for the deferred T22 (`blocked`) transition (ADR-0005): an environment failure with no failed criterion routes to a human.
- `agents/dsf-verify.md` — Verify Sub-agent prompt with the read/execute tool allowlist (`read`, `bash`, `glob`, `grep`; `edit`/`write` denied), the pin-the-T11-commit → read-the-contracts → build-the-command-list → capture-the-environment → run-every-criterion → derive-the-result procedure, the product-vs-environment failure split, and the "never verify a re-derived commit" / "never pass with any criterion failed, unverified, or blocked" hard rules.
- `agents/dsf-orchestrator.md` — "On a request" step 11 dispatches Verify on `ready-for-verify` (T20/T23 → pause for a human; T21 → back to step 8 to fix and re-run); the step-4 guard list gains 9h, the Sub-agent contracts and registry mention `verification_analysis` and the Verify dispatch state.
- `skills/verify/SKILL.md` — distilled from matt-pocock's `implement-spec` and `api-testing`: test-contracts-not-implementations, schema-as-contract, error-path and environment capture, exact-commit discipline, the per-criterion verdict split, and the output contract with the fixed `verification` block.

## Test layout

- `tests/verify-analysis.test.ts` — 35 tests: result/status enums and guards, valid `passed`/`failed`/`blocked` analyses, the cross-field rejections (passed-with-failed, passed-with-not_run, passed-with-empty-criteria, failed-without-failure, blocked-with-failed, blocked-without-unverified), field validations (bad result, non-SHA commit, empty `notes`/`commands_run` entries, bad environment fields, bad criterion/refs), the criterion/format helpers (`formatAcceptanceCriteriaSummary`, `sameCommit`), and `implementationCommitFromAudit` (empty audit, no T11, last-T11-wins, prose-that-only-mentions-a-commit ignored).
- `tests/verify-transitions.test.ts` — 18 tests: 3 smoke transitions (`ready-for-verify → T20 awaiting-human-decision` with the verification artifact and per-criterion summary in the audit reason; `→ T21 ready-to-implement` with the failing criteria listed in the audit event; `→ T23 awaiting-human-decision` for an environment block), 1 exact-commit pin test (a full-length SHA with the audited 7-char prefix is accepted as the same commit), and 14 guard rejections (missing `verification_analysis`, mismatch vs the audit-trail commit, non-SHA commit, verdict/transition mismatch, passed-over-not_run, failed-agent advance, failed-without-failure, wrong statuses, blocked-with-failed-criterion, blocked-without-unverified, missing `verification` artifact type).
- `tests/agent-result.test.ts` — 3 new `verification_analysis` block tests; 8 existing fixtures across the suite gained `verification_analysis: null`.

Total: 423 tests, all passing. Typecheck clean.
