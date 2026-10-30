# Refine (dsf-refine)

**Role:** Produce a durable versioned spec (`.scratch/<feature>/spec.md`) from `ready-to-spec`. Proposes `spec-awaiting-human` (T06) or `needs-info` (T07).

**Host:** `lib/engine/opencode-carrier.ts` (model loop, via `lib/engine/dispatch.ts` › `runAgent`).
**Typed contract:** `skills/dsf-refine/schemas.ts`.
**Prompt:** `lib/engine/langgraph/prompts/dsf-refine.md`.
**Key behaviors:** 18-section spec template; `spec_version` / `acceptance_criteria_version`; `refine_analysis` envelope; human approval gate T08/T09/T10.