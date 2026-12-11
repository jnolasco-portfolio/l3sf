// Typed contract for the refine runtime skill (spec ID #21-23; ticket 03).
// The role prompt at lib/engine/langgraph/prompts/l3sf-refine.md is the single
// source of truth for the human-readable instructions; these Zod schemas are
// what the refine LangGraph subgraph (ticket 05) binds.
// The runtime consumes these contracts directly: the role subgraph binds
// `RoleTooling`, and the registered Skill's stub execute is swapped for the
// role-subgraph adapter at dispatch time (lib/engine/langgraph/skill-executors.ts).
import { z } from "../../lib/zod.ts";

import { RefineAnalysisSchema } from "../../lib/engine/envelope_impl/schemas.ts";
import { makeSkill, stubExecute } from "../../lib/engine/seams/skill.ts";
import type { ToolName } from "../../lib/engine/seams/tools.ts";

// What a refine invocation operates on: the feature whose spec is produced
// (`.scratch/<feature>/spec.md`) and the ticket that requested it.
export const RefineInputSchema = z.object({
  ticket_id: z.string().min(1),
  feature: z.string().min(1),
});

export type RefineInput = z.infer<typeof RefineInputSchema>;

// The output is the `refine_analysis` envelope slot, reused from the canonical
// envelope schemas so the emit node stamps validated data.
export const RefineOutputSchema = RefineAnalysisSchema;

export type RefineOutput = z.infer<typeof RefineOutputSchema>;

// The tool surface this role consumes (names from the canonical list in
// lib/engine/seams/tools.ts). Refine reads the request/domain, calls
// l3sf-research via skill_run, and writes the versioned spec at
// `.scratch/<feature>/spec.md`.
// `write_todo` (ADR-0019) tracks the multi-section lift + embed.
export const RoleTooling: { tools: readonly ToolName[] } = {
  tools: ["read_file", "search_files", "search_content", "apply_patch", "write_file", "skill_run", "write_todo"],
};

// Data-only registration payload for lib/engine/seams/skill-registry.ts. The
// `Skill` is built **in-module** so inference resolves the concrete I/O from
// the local schemas (zod v4 shapes don't infer across module boundaries); the
// registry registers this value unchanged; the runtime swaps the stub execute
// for the role-subgraph adapter at dispatch time (lib/engine/langgraph/skill-executors.ts).
export const refineSkill = makeSkill({
  name: "refine",
  inputSchema: RefineInputSchema,
  outputSchema: RefineOutputSchema,
  execute: stubExecute("refine"),
});