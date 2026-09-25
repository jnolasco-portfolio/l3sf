# Bug report — Implement agent fails to generate valid envelope schema

**Found at:** Phase C — `dsf dispatch 01` (ticket 01 "add-list-todos", state: ready-to-implement)

**Symptom:** The Implement Sub-agent returns "No object generated: response did not match schema" when attempting T11 transition.

**Expected:** The LLM should generate a valid `implement_analysis` block with:
- `commit_sha`: valid git SHA (7-40 hex chars)
- `spec_version`: string
- `acceptance_criteria_version`: string
- `files_changed`: array of strings
- `tests_added`: array of strings
- `known_limitations`: array of strings
- `scope_change`: boolean
- `scope_change_reason`: string (nullable)

**Observed:** The LLM (agnes-2.5-flash) generates invalid JSON or omits required fields.

**Reproducer:**
```sh
export DSF_MODEL="openai/agnes-2.5-flash"
cd /tmp/qa-todo-app
dsf dispatch 01 --feature=todo-app
# Error: dispatch(implement): DISPATCH_FAILED — No object generated: response did not match schema
```

**Source location:** `lib/engine/langgraph/subgraphs/implement.ts` — `toolLoopNode` function

**Suggested fix:**
1. Add auto-correction for invalid `commit_sha` format
2. Add fallback `evidence_refs` when empty
3. Add pre-validation to catch missing fields before returning
