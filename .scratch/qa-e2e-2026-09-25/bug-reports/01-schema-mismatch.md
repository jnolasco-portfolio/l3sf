# Bug report — LLM fails to generate structured output matching DSF schema

**Found at:** Phase C of QA E2E (`/tmp/qa-todo-app/e2e/dsf-qa.sh`) — `dsf dispatch 01` on ticket in `ready-to-implement` state.

**Symptom:** When dispatching a ticket through the Implement worker (T11), the LLM response fails schema validation with "No object generated: response did not match schema." The same error occurs in other dispatch steps that require structured output.

**Expected:** The LLM should generate output matching the DSF envelope schema (with required fields: operation_id, ticket_id, agent, status, proposed_state, current_state_observed, evidence_refs, output_artifacts, created_at).

**Observed:** Model returns unstructured text or incorrectly formatted JSON that doesn't match the expected schema.

**Reproducer:**
```sh
export DSF_OPENAI_BASE_URL="http://localhost:3001/v1"
export DSF_OPENAI_API_KEY="freellmapi-0996c1972306a8c81d596c0065295067f589e74060e8bab0"
export DSF_MODEL="openai/auto"
cd /tmp/qa-todo-app
node node_modules/.bin/tsx bin/dsf.ts dispatch 01 --feature=todo-app
# Error: dispatch failed: DISPATCH_FAILED — No object generated: response did not match schema.
```

**Reproduction environment:**
- DSF source: /home/jnolasco/code/jnolasco/dark-factory (working tree)
- Node: v24.21.0
- Gateway: localhost:3001/v1 (freellmapi, auto-routed via Groq)
- Model: openai/auto

**Source location:** `lib/ai/provider.ts` — OpenAI provider integration. The gateway routes to models that may not support the structured output format expected by DSF's LangGraph subgraphs.

**Suggested fix:** 
1. Add fallback handling for schema validation failures (retry with different formatting, use completion instead of structured output)
2. Or configure model-specific prompts that work with the target LLM's capabilities
