// Workflow role vocabulary (ticket 13 / ADR-0011). The eight workflow roles
// are the vocabulary the dispatch primitive routes on — the provider `ROLES`
// list this module replaces was part of the retired subprocess carrier
// (`lib/engine/providers/`, deleted with ticket 13).
// `planner` is a standalone exerciser, not part of this workflow set.
//
// Since ADR-0030 the roles split by host. `ci` and `merge` are deterministic
// and run as LangGraph subgraphs (`lib/engine/langgraph/subgraphs/`);
// `triage`, `refine`, `implement`, `review` and `verify` run on the opencode
// carrier (`lib/engine/opencode-carrier.ts`) and have no subgraph.
//
// `research` is the eighth: it is reached from refine rather than by its own
// dispatch, but it is a workflow role in every other respect — it has a
// bundled prompt, an agent definition, and its own declared toolset
// (ADR-0017).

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