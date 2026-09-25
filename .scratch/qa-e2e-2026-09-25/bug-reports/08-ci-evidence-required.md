# Bug report — CI transition (T13) requires evidence but worker produces empty evidence_refs

**Found at:** Phase C of QA E2E — `dsf dispatch 04` (ticket 04 "ambiguous", state: ready-for-ci)

**Symptom:** The CI Sub-agent returns an envelope with empty `evidence_refs` array. The orchestrator rejects it with: `"transition T13 requires evidence but agent_result.evidence_refs is empty"`.

**Expected:** CI worker must produce evidence references (test-report, build-log artifacts) when running CI checks.

**Observed:** LLM generates a valid envelope but fails to include any evidence references, preventing T13 transition.

**Reproducer:**
```sh
export DSF_MODEL="openai/agnes-2.5-flash"
cd /tmp/qa-todo-app
# After ticket reaches ready-for-ci state:
dsf dispatch 04 --feature=todo-app
# Error: transition T13 requires evidence but agent_result.evidence_refs is empty
```

**Source location:** `lib/orchestrator-decide.ts` — T13 policy requires `evidence_refs` with artifact types `["test-report", "build-log"]`.

**Impact:** Blocks all CI, Review, Verify, and Merge transitions. No ticket can progress past `ready-for-ci`.

**Suggested fix:**
1. Add default evidence generation in CI subgraph when LLM fails to produce real artifacts.
2. Or: make evidence_refs optional for CI transition (debatable — may reduce traceability).
3. Or: strengthen CI prompt to explicitly require evidence_refs with commit reference.
