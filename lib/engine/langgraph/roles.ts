// Workflow role vocabulary (ticket 13 / ADR-0011). The seven workflow roles
// are carried by LangGraph subgraphs (`lib/engine/langgraph/subgraphs/`) —
// the provider `ROLES` list this module replaces was part of the retired
// subprocess carrier (`lib/engine/providers/`, deleted with ticket 13).
// `planner` is a standalone exerciser, not part of this workflow set.

export const ROLES = [
  "triage",
  "refine",
  "implement",
  "ci",
  "review",
  "verify",
  "merge",
] as const;

export type Role = (typeof ROLES)[number];