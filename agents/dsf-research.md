# Research (dsf-research)

**Role:** Produce a typed ResearchArtifact envelope from a research phase invoked by dsf-refine via skill_run. Pre-computes context7 IDs, repo anchors, recommendations, and (opt-in) web search results that smaller models need to build correctly.

**Subgraph:** `lib/engine/langgraph/subgraphs/research.ts`.
**Skill:** `skills/dsf-research/` + prompt `lib/engine/langgraph/prompts/dsf-research.md`.
**Key behaviors:** ResearchArtifact envelope shape; context7_query tool; web_search (gated, opt-in); ADR-compliance check; never authors ACs.