# 08: Verify Sub-agent

**What to build:** A `ready-for-verify` ticket is dispatched to the Verify Sub-agent, which validates every acceptance criterion against the exact reviewed commit, runs required end-to-end or behavioral checks, captures commands + environment + dependency lock hash, and produces reproducible proof artifacts. The Orchestrator transitions the ticket to `awaiting-human-decision` if all criteria pass (with the verification artifact recorded), or back to `ready-to-implement` if any criterion fails.

**Blocked by:** 03 (testable with stub prior Sub-agents)

**Status:** ready-for-agent

- [ ] `agents/dsf-verify.md` exists with prompt + tool allowlist (`read`, `bash`, `glob`, `grep` — no `edit`; can execute verification commands but cannot mutate source)
- [ ] `skills/verify/SKILL.md` exists, distilled from matt-pocock's `implement-spec` / `api-testing` skills, adapted to emit the `verification` schema
- [ ] Orchestrator dispatches to Verify on `ready-for-verify` tickets
- [ ] Verify validates against the exact reviewed commit (not a re-derived commit)
- [ ] Verify runs every acceptance criterion individually and records per-criterion status (`passed | failed | not_run | blocked`) with evidence refs
- [ ] Verify captures `commands_run[]` and `environment` (operating_system, runtime_versions, dependency_lock_hash)
- [ ] Verify emits a `verification` block: `commit_sha`, `acceptance_criteria_results[]`, `commands_run[]`, `environment`, `result` (`passed | failed | blocked`)
- [ ] Verify distinguishes product failures from environment failures
- [ ] Verification cannot pass if any required acceptance criterion is failed, unverified, or blocked
- [ ] On all criteria pass → `awaiting-human-decision` with the verification artifact recorded
- [ ] On any criterion failure → `ready-to-implement` with the failing criteria listed in `## Audit`
- [ ] Demo: ticket at `ready-for-verify` → all criteria pass → `awaiting-human-decision` with full verification block in `## Audit`
