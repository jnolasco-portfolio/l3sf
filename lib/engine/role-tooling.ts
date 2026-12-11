// Per-role tool declarations, in a dependency-light module.
//
// `lib/engine/langgraph/role-tools.ts` binds these to live seams for the
// in-process loop. The MCP bridge (`lib/mcp/server.ts`) needs the same map to
// scope a role dispatch, and importing `role-tools.ts` there would pull the
// `ai` package into every bridge subprocess. The map lives here instead; both
// consumers import it.
import type { Role } from "./langgraph/roles.ts";
import type { ToolName } from "./seams/tools.ts";

import { RoleTooling as TriageTooling } from "../../skills/l3sf-triage/schemas.ts";
import { RoleTooling as RefineTooling } from "../../skills/l3sf-refine/schemas.ts";
import { RoleTooling as ResearchTooling } from "../../skills/l3sf-research/schemas.ts";
import { RoleTooling as ImplementTooling } from "../../skills/l3sf-implement/schemas.ts";
import { RoleTooling as ReviewTooling } from "../../skills/l3sf-review/schemas.ts";
import { RoleTooling as VerifyTooling } from "../../skills/l3sf-verify/schemas.ts";
import { RoleTooling as MergeTooling } from "../../skills/l3sf-merge/schemas.ts";

export const ROLE_TOOLING: Readonly<Record<Role, { tools: readonly ToolName[] }>> = {
  triage: TriageTooling,
  refine: RefineTooling,
  // The research role declares the context7 and web search tools it
  // documents (ADR-0017). Before this entry existed, the research subgraph
  // had no slot for its own toolset and borrowed refine's, which declares
  // neither — so the research sub-skill could not call the tools its
  // prompt tells it to call.
  research: ResearchTooling,
  implement: ImplementTooling,
  review: ReviewTooling,
  verify: VerifyTooling,
  merge: MergeTooling,
  // ci binds no model-visible tools — its subgraph is deterministic (ticket
  // 10) and never consults this map.
  ci: { tools: [] },
};

/** Whether a string names a role this build declares tooling for. */
export function isRole(value: string): value is Role {
  return Object.prototype.hasOwnProperty.call(ROLE_TOOLING, value);
}
