# Research (l3sf-research)

**Role:** Emit the typed ResearchArtifact envelope for a L3SF refine pass's research phase.

**Host:** `lib/engine/opencode-carrier.ts` (model loop, via `lib/engine/dispatch.ts` › `runAgent`).
**Typed contract:** `skills/l3sf-research/schemas.ts`.
**Prompt:** `lib/engine/langgraph/prompts/l3sf-research.md`.
**Key behaviors:** Four-section envelope (deps, anchors, recommendations, ADR-compliance); `context7_query` always; `web_search` opt-in; refine owns ACs.