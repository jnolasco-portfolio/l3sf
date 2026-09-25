# Bug report — Refine worker produces incomplete spec (missing required template elements)

**Found at:** Phase C of QA E2E — `dsf dispatch 04` (ticket 04 "ambiguous", state: ready-to-spec)

**Symptom:** The Refine Sub-agent returns an envelope where `refine_analysis.elements` is missing required template elements. The orchestrator rejects it with: `"transition T06 requires the spec to cover every template element; missing from refine_analysis.elements: functional_requirements, error_handling_requirements, observability_requirements"`.

**Expected:** Refine worker must produce a spec covering all required template elements from `SPEC_ELEMENTS` (see `lib/refine-analysis.ts`).

**Observed:** LLM returned a spec with only a subset of elements (e.g., `problem_statement`, `goals_and_non_goals`) but omitted critical sections like `functional_requirements`, `error_handling_requirements`, `observability_requirements`.

**Reproducer:**
```sh
export DSF_MODEL="openai/agnes-2.5-flash"
cd /tmp/qa-todo-app
dsf dispatch 04 --feature=todo-app
# Error: transition T06 requires the spec to cover every template element
```

**Source location:** `lib/orchestrator-decide.ts` — validates `refine_analysis.elements` against required `SPEC_ELEMENTS`. Missing elements cause T06 rejection.

**Suggested fix:**
1. Strengthen the refine prompt to explicitly list all required template elements.
2. Add a pre-validation check in the refine subgraph that verifies all elements are present before emitting.
3. Or: make the orchestrator more lenient by allowing partial specs with a warning (debatable — may reduce spec quality).
