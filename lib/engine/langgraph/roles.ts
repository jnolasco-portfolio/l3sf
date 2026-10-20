// Workflow role vocabulary (ticket 13 / ADR-0011). The eight workflow roles
// are carried by LangGraph subgraphs (`lib/engine/langgraph/subgraphs/`) —
// the provider `ROLES` list this module replaces was part of the retired
// subprocess carrier (`lib/engine/providers/`, deleted with ticket 13).
// `planner` is a standalone exerciser, not part of this workflow set.
//
// `research` is the eighth: it is reached through `skill_run('dsf-research')`
// from refine rather than by its own dispatch, but it is a workflow role in
// every other respect — it has a bundled prompt, an agent definition, a
// LangGraph subgraph, and its own declared toolset (ADR-0017).

export const ROLES = [
  "triage",
  "refine",
  "research",
  "implement",
  "ci",
  "review",
  "verify",
  "merge",
] as const;

export type Role = (typeof ROLES)[number];