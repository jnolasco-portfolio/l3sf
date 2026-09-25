# Bug report — Triage worker returns empty `proposed_state` string

**Found at:** Phase D of QA E2E — `dsf dispatch 05` (ticket 05 "duplicate", state: needs-triage)

**Symptom:** The Triage Sub-agent returns an envelope with `proposed_state: ""` (empty string). The orchestrator rejects it with: `"agent_result.proposed_state '' is not a valid ticket state"`.

**Expected:** Triage must propose one of: `needs-info`, `ready-to-spec`, or `wontfix`.

**Observed:** LLM generated an envelope but left `proposed_state` as an empty string, which fails state validation.

**Reproducer:**
```sh
export DSF_MODEL="openai/agnes-2.5-flash"
cd /tmp/qa-todo-app
# Create a duplicate ticket and dispatch:
echo '# 05: Duplicate of 01' > .scratch/todo-app/issues/05-duplicate.md
dsf dispatch 05 --feature=todo-app
# Error: agent_result.proposed_state '' is not a valid ticket state
```

**Source location:** `lib/orchestrator-decide.ts` — validates `proposed_state` against `TICKET_STATES`. Empty string fails validation.

**Suggested fix:**
1. Add fallback default for empty `proposed_state` in the orchestrator (e.g., route to `needs-info`).
2. Strengthen the triage prompt to explicitly require one of the three valid states.
3. Add schema-level non-empty string constraint on `proposed_state` in the envelope schema.
