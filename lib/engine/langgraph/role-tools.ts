// Per-role tool binding (Phase 5.2 of the remediation; the collapse of the
// six near-identical `tools-bind.ts` files). `ROLE_TOOLING` is the single
// map from role to its declared tool subset (from each role's schemas.ts),
// and `bindRoleTools(role, toolDeps, gate)` wraps that subset with real
// Workspace/ArtifactStore/SkillRegistry-backed executes.
//
// The `ai`-SDK `ToolSet` shape has no production caller since ticket /32:
// every role with a model loop now runs on the opencode carrier, and the
// bridge (`lib/mcp/server.ts`) executes the same bodies from
// `lib/engine/seams/tools.ts`. The binder stays because it is the direct
// wiring test for that shared catalog — a role's declared subset still has
// to resolve to working bodies, and this is where that is checked without a
// harness in the loop.
import type { ToolSet } from "ai";

import type { Role } from "./roles.ts";
import { wiredTools, type ToolDeps } from "../seams/tools.ts";
import type { PolicyGate } from "../seams/policy-gate.ts";

// The map itself lives in `lib/engine/role-tooling.ts` so the MCP bridge can
// import it without pulling the `ai` package into a bridge subprocess.
export { ROLE_TOOLING } from "../role-tooling.ts";
import { ROLE_TOOLING } from "../role-tooling.ts";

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