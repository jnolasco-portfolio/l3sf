# Research (dsf-research)

**Role:** Emit the typed ResearchArtifact envelope for a DSF refine pass's research phase.

**Subgraph:** `lib/engine/langgraph/subgraphs/research.ts`.
**Skill:** `skills/dsf-research/` + prompt `lib/engine/langgraph/prompts/dsf-research.md`.
**Key behaviors:** Four-section envelope (deps, anchors, recommendations, ADR-compliance); `context7_query` always; `web_search` opt-in; refine owns ACs.