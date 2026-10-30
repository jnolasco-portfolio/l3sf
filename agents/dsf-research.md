# Research (dsf-research)

**Role:** Emit the typed ResearchArtifact envelope for a DSF refine pass's research phase.

**Host:** `lib/engine/opencode-carrier.ts` (model loop, via `lib/engine/dispatch.ts` › `runAgent`).
**Typed contract:** `skills/dsf-research/schemas.ts`.
**Prompt:** `lib/engine/langgraph/prompts/dsf-research.md`.
**Key behaviors:** Four-section envelope (deps, anchors, recommendations, ADR-compliance); `context7_query` always; `web_search` opt-in; refine owns ACs.