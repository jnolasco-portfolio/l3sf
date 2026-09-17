# 07: Review Sub-agent

**What to build:** A `ready-for-review` ticket is dispatched to the Review Sub-agent, which evaluates the diff against the 12-dimension rubric and emits `review_finding` records (with severity). The Orchestrator transitions the ticket to `ready-for-verify` if no blocking findings remain, or back to `ready-to-implement` if blocking findings exist.

**Blocked by:** 03 (testable with stub prior Sub-agents)

**Status:** ready-for-agent

- [x] `agents/dsf-review.md` exists with prompt + read-only tool allowlist (`read`, `glob`, `grep` only — no `edit`, no `write`, no `bash`)
- [x] `skills/review/SKILL.md` exists, distilled from matt-pocock's `code-review` skill, adapted to emit the `review_finding` schema
- [x] Orchestrator dispatches to Review on `ready-for-review` tickets
- [x] Review evaluates the diff against 12 dimensions: correctness, scope compliance, maintainability, design quality, security, data safety, performance (where relevant), test quality, migration safety, documentation, ADR compliance, observability and operability
- [x] Review emits `review_finding` records with: `finding_id`, `severity` (`blocking | non_blocking | informational`), `file`, `location`, `description`, `impact`, `recommendation`
- [x] A review may approve only when no blocking findings remain
- [x] On no blocking findings → `ready-for-verify` with the review artifact recorded
- [x] On one or more blocking findings → `ready-to-implement` with findings listed in `## Audit`
- [x] Demo: ticket at `ready-for-review` → review finds one non-blocking nit → `ready-for-verify`; alternatively, blocking finding → `ready-to-implement`

## Implementation summary

- `lib/review-analysis.ts` — the `ReviewAnalysis` schema (`result` (`approved | changes_requested | human_decision_required`), `reviewed_commit_sha`, `findings[]`, `reason`) and the `ReviewFinding` records (`finding_id`, `dimension`, `severity`, `file`, `location`, `description`, `impact`, `recommendation`). `REVIEW_DIMENSIONS` names the twelve rubric dimensions, each finding is tagged with one. `validateReviewAnalysis` enforces the severity/verdict contract (spec ID #23): `approved` → zero blocking findings, `changes_requested` → at least one blocking finding, `human_decision_required` → at least one finding and no blocking finding. `hasBlockingFindings` / `blockingFindings` / `formatBlockingFindings` drive the step-9g guard and the audit-event listing.
- `lib/agent-result.ts` — envelope extended with the required-null field `review_analysis` (`ReviewAnalysis | null`), validated on the wire (absent → `null`).
- `lib/orchestrator-decide.ts` — new step-9g guard block (T17/T18/T19): T18 requires `review_analysis.result: "approved"`, zero blocking findings, and `status: "succeeded"`; T17 requires `result: "changes_requested"`, at least one blocking finding, a non-empty `reason`, and `status: "failed"`; T19 requires `result: "human_decision_required"`, at least one finding, no blocking findings, a non-empty `reason`, and `status: "human_decision_required"`. All three require a SHA-shaped `reviewed_commit_sha`. `transitionReason` binds the review verdict into the audit event — and on T17 lists every blocking finding (`F-1 [correctness] src/feature.ts:22 — <description>`) so `## Audit` carries the findings themselves.
- `agents/dsf-review.md` — Review Sub-agent prompt with the read-only tool allowlist (`read`, `glob`, `grep`; `edit`/`write`/`bash` denied), the pin-the-audit-commit → read-the-spec → evaluate-the-12-dimensions → assign-severities → pick-a-verdict procedure, and the "never approve with a blocking finding outstanding" hard rule.
- `agents/dsf-orchestrator.md` — "On a request" step 10 dispatches Review on `ready-for-review` (T17 → back to step 8 to fix and re-run CI; T18 → step 11 verify; T19 → pause); the step-4 guard list, decision-procedure step 7, Sub-agent contracts, and the Sub-agent registry mention the review gate and `review_analysis`.
- `skills/review/SKILL.md` — distilled from matt-pocock's `code-review`: pin the fixed point from the audit trail, identify the spec source, check the implementer's known limitations, the twelve-dimension rubric (including the Fowler smell baseline as the maintainability/design-quality judgement-call vocabulary), severity rules, and the output contract with the fixed `review_finding` fields.

## Test layout

- `tests/review-analysis.test.ts` — 22 tests: dimension/severity/result enums, valid `approved`/`changes_requested`/`human_decision_required` analyses, the verdict/severity cross-field rejections (approved-with-blocking, changes-without-blocking, human-with-blocking, human-without-findings), field validations (bad result, non-SHA commit, empty reason, malformed findings/dimensions/severity), and `hasBlockingFindings`/`formatBlockingFindings`.
- `tests/review-transitions.test.ts` — 14 tests: 3 smoke transitions (`ready-for-review → T18 ready-for-verify` with the review artifact; `→ T17 ready-to-implement` with the blocking finding listed in the audit event; `→ T19 awaiting-human-decision`) and 11 guard rejections (missing `review_analysis`, verdict/transition mismatch, approved-with-blocking, failed-agent advance, changes-without-blocking, non-SHA commit, human-with-blocking, human-without-findings, wrong status, missing `review` artifact type).
- `tests/agent-result.test.ts`, `tests/orchestrator-decide.test.ts`, `tests/implement-transitions.test.ts`, `tests/refine-transitions.test.ts`, `tests/triage-transitions.test.ts`, `tests/ticket-lifecycle-smoke.test.ts` — `review_analysis: null` added to the `AgentResult` fixtures.

Total: 367 tests, all passing. Typecheck clean.