// SDK-wrapped tool surface for the implement role (spec ID #18; ticket 03).
// Subgraphs get their tools through this one binding so the wrap is uniform:
// `bindTools(RoleTooling.tools)` from the canonical catalog.
import { bindTools, type ToolName } from "../../lib/engine/seams/tools.ts";

import { RoleTooling } from "./schemas.ts";

export const roleTools = bindTools(RoleTooling.tools);

export const roleToolNames: readonly ToolName[] = RoleTooling.tools;