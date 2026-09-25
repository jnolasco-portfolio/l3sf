# Bug report — Refine worker returns wrong envelope `kind` (returns "ci" instead of "refine")

**Found at:** Phase C of QA E2E — `dsf dispatch 04` (ticket 04 "ambiguous", state: ready-to-spec)

**Symptom:** The Refine Sub-agent returns an envelope with `kind: "ci"` instead of `kind: "refine"`. The dispatch verb rejects it with: `"refine tool loop must return a kind: 'refine' envelope, got kind: 'ci'"`.

**Expected:** Refine worker must always return an envelope with `kind: "refine"` when dispatched from `ready-to-spec` state.

**Observed:** LLM (agnes-2.5-flash via freellmapi) hallucinated a `kind: "ci"` envelope instead of the correct `kind: "refine"` envelope.

**Reproducer:**
```sh
export DSF_MODEL="openai/agnes-2.5-flash"
cd /tmp/qa-todo-app
dsf dispatch 04 --feature=todo-app
# Error: refine tool loop must return a kind: "refine" envelope, got kind: "ci"
```

**Source location:** `lib/engine/langgraph/subgraphs/refine.ts` — the `toolLoopNode` validates `result.output.kind == "refine"` but the LLM produced a `kind: "ci"` envelope.

**Suggested fix:**
1. Add explicit prompt instruction in the refine role prompt to always emit `kind: "refine"`.
2. Add a pre-validation step in `toolLoopNode` that catches wrong-kind envelopes and retries with a clarification prompt.
3. Consider adding `kind` to the `generateObject` schema enforcement (it already is, but the model ignores it).
