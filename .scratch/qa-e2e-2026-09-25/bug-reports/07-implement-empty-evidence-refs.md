# Bug report — Implement worker emits envelope with empty evidence_refs

**Found at:** Phase C of QA E2E — `dsf dispatch 01` (ticket 01 "add-list-todos", state: ready-to-implement)

**Symptom:** The Implement Sub-agent returns an envelope where `evidence_refs` is empty. The orchestrator rejects it with: `"transition T11 requires evidence but agent_result.evidence_refs is empty"`.

**Expected:** Implement worker must produce at least one evidence reference (e.g., a diff artifact, commit record, or test report).

**Observed:** LLM generated a valid envelope structure but failed to include any evidence references, likely because it couldn't access the workspace tools to read the actual files.

**Reproducer:**
```sh
export DSF_MODEL="openai/agnes-2.5-flash"
cd /tmp/qa-todo-app
dsf dispatch 01 --feature=todo-app
# Error: transition T11 requires evidence but agent_result.evidence_refs is empty
```

**Source location:** `lib/orchestrator-decide.ts` — T11 transition validation requires non-empty `evidence_refs`.

**Suggested fix:**
1. Strengthen the implement prompt to explicitly require evidence_refs.
2. Add a default evidence artifact when the LLM can't produce real ones (e.g., a synthetic diff).
3. Or: make evidence_refs optional for the implement transition (debatable — may reduce traceability).
