// Per-role tool binding (Phase 5.2 of the remediation; the collapse of the
// six near-identical `tools-bind.ts` files). `ROLE_TOOLING` is the single
// map from role to its declared tool subset (from each role's schemas.ts),
// and `bindRoleTools(role, toolDeps, gate)` wraps that subset with real
// Workspace/ArtifactStore/SkillRegistry-backed executes. Subgraph builders
// fall back to their contract-only `roleTools` binding when no `ToolDeps`
// are supplied, so subgraph-only callers and tests stay unchanged.
import type { ToolSet } from "ai";

import type { Role } from "./roles.ts";
import { wiredTools, type ToolDeps } from "../seams/tools.ts";
import type { PolicyGate } from "../seams/policy-gate.ts";
import type { ToolName } from "../seams/tools.ts";

import { RoleTooling as TriageTooling } from "../../../skills/dsf-triage/schemas.ts";
import { RoleTooling as RefineTooling } from "../../../skills/dsf-refine/schemas.ts";
import { RoleTooling as ResearchTooling } from "../../../skills/dsf-research/schemas.ts";
import { RoleTooling as ImplementTooling } from "../../../skills/dsf-implement/schemas.ts";
import { RoleTooling as ReviewTooling } from "../../../skills/dsf-review/schemas.ts";
import { RoleTooling as VerifyTooling } from "../../../skills/dsf-verify/schemas.ts";
import { RoleTooling as MergeTooling } from "../../../skills/dsf-merge/schemas.ts";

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

// Wires a role's declared tools to the call's seam instances. Without a gate
// the wrapped executes fall through to the workspace/artifact-store/skill
// bodies (the workspace itself still asserts its own policy gate); the
// dispatch primitive passes the configured gate so denied calls throw
// `PolicyDeniedError` before the body runs.
export function bindRoleTools(
  role: Role,
  toolDeps: ToolDeps,
  gate?: PolicyGate,
): ToolSet {
  const declared = ROLE_TOOLING[role]?.tools ?? [];
  return wiredTools(declared, toolDeps, gate);
}