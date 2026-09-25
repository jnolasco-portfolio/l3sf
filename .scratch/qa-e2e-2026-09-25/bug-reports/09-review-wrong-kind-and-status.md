# Bug report — Review worker returns wrong envelope kind and status

**Found at:** Phase C of QA E2E — `dsf dispatch 04` (ticket 04 "ambiguous", state: ready-for-review)

**Symptom:** The Review Sub-agent returns an envelope with `kind: "ci"` instead of `kind: "review"`, and/or `status: "failed"` instead of `status: "succeeded"` or `status: "changes_requested"`. The dispatch verb rejects it with various errors depending on the exact failure mode.

**Expected:** Review worker must return an envelope with:
- `kind: "review"`
- `status: "succeeded"` or `"changes_requested"` or `"human_decision_required"`
- `review_analysis.result: "approved"` or `"changes_requested"` or `"human_decision_required"`
- Non-empty `evidence_refs` with at least one `review` artifact

**Observed:** LLM consistently returns wrong envelope `kind` (often `"ci"`) and sometimes invalid `status` values.

**Reproducer:**
```sh
export DSF_MODEL="openai/agnes-2.5-flash"
cd /tmp/qa-todo-app
# After ticket reaches ready-for-review state:
dsf dispatch 04 --feature=todo-app
# Various errors:
# - "review tool loop must return a kind: 'review' envelope, got kind: 'ci'"
# - "transition T17 requires evidence but agent_result.evidence_refs is empty"
# - "agent_result.status is 'failed' but transition T19 would advance"
# - "No object generated: response did not match schema"
```

**Source location:** `lib/engine/langgraph/subgraphs/review.ts` — toolLoopNode validates envelope kind and status.

**Suggested fix:**
1. Add auto-correction for envelope `kind` (similar to refine.ts fix).
2. Strengthen prompt to explicitly require `kind: "review"` and valid `status` values.
3. Add default evidence artifact generation when LLM fails to produce one.
4. Consider adding a pre-validation retry with corrective prompt.
