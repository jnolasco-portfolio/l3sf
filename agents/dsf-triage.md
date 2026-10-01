# Triage (dsf-triage)

**Role:** Classify tickets through the canonical state machine (`needs-triage` → `needs-info` / `ready-to-spec` / `wontfix`).

**Subgraph:** `lib/engine/langgraph/subgraphs/triage.ts` — `plan` → `toolLoop` (ToolLoopAgent) → `emit` → repair/give_up.

**Skill (typed contract):** `skills/dsf-triage/schemas.ts` + `skills/dsf-triage/SKILL.md`.
**Prompt:** `lib/engine/langgraph/prompts/dsf-triage.md`.

**Key behaviors:** duplicate detection against `.scratch/<feature>/issues/`; proposal of exactly one DSF Canonical state (`needs-info`, `ready-to-spec`, `wontfix`); never writes briefs (refine does); produces `triage_analysis` envelope.
**Agent identity:** `agent: "dsf-triage"`, actor type `agent`.
