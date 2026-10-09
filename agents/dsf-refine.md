# Refine (dsf-refine)

**Role:** Produce a durable versioned spec (`.scratch/<feature>/spec.md`) from `ready-to-spec`. Proposes `spec-awaiting-human` (T06) or `needs-info` (T07).

**Skill:** `skills/dsf-refine/` + prompt `lib/engine/langgraph/prompts/dsf-refine.md`.
**Subgraph:** `lib/engine/langgraph/subgraphs/refine.ts`.
**Key behaviors:** 18-section spec template; `spec_version` / `acceptance_criteria_version`; `refine_analysis` envelope; human approval gate T08/T09/T10.