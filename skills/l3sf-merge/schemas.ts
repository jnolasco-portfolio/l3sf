// Typed contract for the merge runtime skill (spec ID #21-23; ticket 03).
// The role prompt at lib/engine/langgraph/prompts/l3sf-merge.md is the single
// source of truth for the human-readable instructions; these Zod schemas are
// what the merge LangGraph subgraph (ticket 09) binds.
// The runtime consumes these contracts directly: the role subgraph binds
// `RoleTooling`, and the registered Skill's stub execute is swapped for the
// role-subgraph adapter at dispatch time (lib/engine/langgraph/skill-executors.ts).
import { z } from "../../lib/zod.ts";

import { MergeAnalysisSchema } from "../../lib/engine/envelope_impl/schemas.ts";
import { makeSkill, stubExecute } from "../../lib/engine/seams/skill.ts";
import type { ToolName } from "../../lib/engine/seams/tools.ts";

// What a merge invocation operates on: the ticket being merged and the
// approved target branch its merge guards are validated against.
export const MergeInputSchema = z.object({
  ticket_id: z.string().min(1),
  target_branch: z.string().min(1),
});

export type MergeInput = z.infer<typeof MergeInputSchema>;

// The output is the `merge_analysis` envelope slot, reused from the canonical
// envelope schemas so the emit node stamps validated data.
export const MergeOutputSchema = MergeAnalysisSchema;

export type MergeOutput = z.infer<typeof MergeOutputSchema>;

// The tool surface this role consumes (names from the canonical list in
// lib/engine/seams/tools.ts). Merge is deterministic (Implementation Decision
// 17): its subgraph runs `git merge` via the Repository seam and binds no
// model-visible tools — the declared list is empty on purpose.
export const RoleTooling: { tools: readonly ToolName[] } = {
  tools: [],
};

// Data-only registration payload for lib/engine/seams/skill-registry.ts. The
// `Skill` is built **in-module** so inference resolves the concrete I/O from
// the local schemas (zod v4 shapes don't infer across module boundaries); the
// registry registers this value unchanged; the runtime swaps the stub execute
// for the role-subgraph adapter at dispatch time (lib/engine/langgraph/skill-executors.ts).
export const mergeSkill = makeSkill({
  name: "merge",
  inputSchema: MergeInputSchema,
  outputSchema: MergeOutputSchema,
  execute: stubExecute("merge"),
});