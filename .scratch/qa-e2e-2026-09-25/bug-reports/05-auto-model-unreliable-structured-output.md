# Bug report — `openai/auto` model produces garbage structured output (Chinese chars in JSON)

**Found at:** Phase C of QA E2E — `dsf dispatch 06` (ticket 06 "already-shipped", state: needs-triage) with `DSF_MODEL=openai/auto`

**Symptom:** When using `openai/auto` (gateway auto-router), the LLM returns completely corrupted JSON containing Chinese characters (`一个_triage_id`) and malformed field names. The structured output parser fails with: `"No matching discriminator"`.

**Expected:** All models routed through the gateway should produce valid JSON matching the envelope schema.

**Observed:** The `auto` router selected a model that cannot handle the complex Zod schema (nested discriminated union with 8 variants). The output contained garbled text.

**Reproducer:**
```sh
export DSF_MODEL="openai/auto"
cd /tmp/qa-todo-app
dsf dispatch 06 --feature=todo-app
# Error: No object generated: response did not match schema.
# Value contains: {"triage_envelope":"{\"triage_id\": \"01\",一个_triage_id\":...}"}
```

**Workaround:** Use explicit model `openai/agnes-2.5-flash` instead of `openai/auto`.

**Suggested fix:**
1. Add model-level health check before dispatch: verify the selected model can produce valid structured output (canary test).
2. Or: add a retry with a simpler fallback model when structured output fails.
3. Document which gateway models support DSF's structured output requirements.
