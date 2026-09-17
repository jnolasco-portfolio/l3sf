# 06: Implement Sub-agent

**What to build:** A `ready-to-implement` ticket (with an approved spec) is dispatched to the Implement Sub-agent, which writes code, tests, and a single commit per the approved specification. The Orchestrator then runs CI inline (static checks + tests via `bash`) and transitions the ticket to `ready-for-review` on success, or back to `ready-to-implement` on failure (with the failure classified as implementation, test, static-analysis, infrastructure, dependency, or flaky).

**Blocked by:** 03 (testable with stub Triage + Refine)

**Status:** ready-for-agent

- [ ] `agents/dsf-implement.md` exists with prompt + tool allowlist (`read`, `write`, `edit`, `bash`, `glob`, `grep` — full edit access)
- [ ] `skills/implement/SKILL.md` exists, distilled from matt-pocock's `implement` / `tdd` skills, adapted to also emit the implementation commit and known-limitations report
- [ ] Orchestrator dispatches to Implement on `ready-to-implement` tickets
- [ ] Implement follows only the approved specification and applicable ADRs (no unrelated refactoring)
- [ ] Implement writes tests (test-first discipline per the skill) and reports the resulting commit SHA
- [ ] Implement does not proceed if it detects a needed scope change; it returns `agent_result.status: human_decision_required` instead
- [ ] Implement records known limitations and unresolved risks in its `agent_result.reason`
- [ ] Orchestrator runs CI inline after Implement reports done: static checks + automated tests via `bash`
- [ ] CI failures are classified into one of: implementation, test, static-analysis, security/compliance, infrastructure, dependency, flaky/indeterminate
- [ ] On CI pass → `ready-for-review`; on reproducible implementation or test failure → `ready-to-implement` with the classification in `## Audit`; on infrastructure/policy failure → `awaiting-human-decision` (per Phase 1 scope, since `blocked` is Phase 2)
- [ ] Demo: ticket at `ready-to-implement` → code committed → CI passes inline → `ready-for-review` with full audit chain
