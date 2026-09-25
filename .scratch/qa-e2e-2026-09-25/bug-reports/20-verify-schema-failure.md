# Bug report — Verify agent fails to generate valid envelope schema

**Found at:** Phase C — `dsf dispatch 04` (ticket 04 "ambiguous", state: ready-for-verify)

**Symptom:** The Verify Sub-agent returns "verify envelope failed the verification contract: $: verification_analysis must be an object" when attempting T20 transition.

**Expected:** The LLM should generate a valid `verification_analysis` block with:
- `result`: "passed" | "failed" | "blocked"
- `commit_sha`: valid git SHA
- `acceptance_criteria_results`: array of criterion results
- `commands_run`: array of strings
- `environment`: object with OS and runtime info

**Observed:** The LLM generates an envelope but `verification_analysis` is missing or malformed.

**Reproducer:**
```sh
export DSF_MODEL="openai/agnes-2.5-flash"
cd /tmp/qa-todo-app
# After ticket reaches ready-for-verify state (via T18 review approval)
dsf dispatch 04 --feature=todo-app
# Error: verify envelope failed the verification contract: $: verification_analysis must be an object
```

**Source location:** `lib/engine/langgraph/subgraphs/verify.ts` — `toolLoopNode` function

**Suggested fix:**
1. Add auto-correction for missing `verification_analysis`
2. Add default values for missing fields
3. Add pre-validation before returning envelope
