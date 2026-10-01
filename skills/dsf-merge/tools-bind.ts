// SDK-wrapped tool surface for the merge role (spec ID #18; ticket 03).
// Merge is deterministic (Implementation Decision 17): its subgraph runs
// `git merge` via the Repository seam and binds no model-visible tools —
// the binding is an empty set on purpose.
import { bindTools, type ToolName } from "../../lib/engine/seams/tools.ts";

import { RoleTooling } from "./schemas.ts";

export const roleTools = bindTools(RoleTooling.tools);

export const roleToolNames: readonly ToolName[] = RoleTooling.tools;