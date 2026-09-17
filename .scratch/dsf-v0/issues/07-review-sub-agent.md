# 07: Review Sub-agent

**What to build:** A `ready-for-review` ticket is dispatched to the Review Sub-agent, which evaluates the diff against the 12-dimension rubric and emits `review_finding` records (with severity). The Orchestrator transitions the ticket to `ready-for-verify` if no blocking findings remain, or back to `ready-to-implement` if blocking findings exist.

**Blocked by:** 03 (testable with stub prior Sub-agents)

**Status:** ready-for-agent

- [ ] `agents/dsf-review.md` exists with prompt + read-only tool allowlist (`read`, `glob`, `grep` only — no `edit`, no `write`, no `bash`)
- [ ] `skills/review/SKILL.md` exists, distilled from matt-pocock's `code-review` skill, adapted to emit the `review_finding` schema
- [ ] Orchestrator dispatches to Review on `ready-for-review` tickets
- [ ] Review evaluates the diff against 12 dimensions: correctness, scope compliance, maintainability, design quality, security, data safety, performance (where relevant), test quality, migration safety, documentation, ADR compliance, observability and operability
- [ ] Review emits `review_finding` records with: `finding_id`, `severity` (`blocking | non_blocking | informational`), `file`, `location`, `description`, `impact`, `recommendation`
- [ ] A review may approve only when no blocking findings remain
- [ ] On no blocking findings → `ready-for-verify` with the review artifact recorded
- [ ] On one or more blocking findings → `ready-to-implement` with findings listed in `## Audit`
- [ ] Demo: ticket at `ready-for-review` → review finds one non-blocking nit → `ready-for-verify`; alternatively, blocking finding → `ready-to-implement`
