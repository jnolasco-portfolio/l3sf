// Typed contract for the review runtime skill (spec ID #21-23; ticket 03).
// The role prompt at lib/engine/langgraph/prompts/l3sf-review.md is the single
// source of truth for the human-readable instructions; these Zod schemas are
// what the review LangGraph subgraph (ticket 07) binds.
// The runtime consumes these contracts directly: the role subgraph binds
// `RoleTooling`, and the registered Skill's stub execute is swapped for the
// role-subgraph adapter at dispatch time (lib/engine/langgraph/skill-executors.ts).
import { z } from "../../lib/zod.ts";

import { ReviewAnalysisSchema } from "../../lib/engine/envelope_impl/schemas.ts";
import { makeSkill, stubExecute } from "../../lib/engine/seams/skill.ts";
import type { ToolName } from "../../lib/engine/seams/tools.ts";

// What a review invocation operates on: the ticket whose commit is under
// review, and the exact commit SHA the review is pinned to.
export const ReviewInputSchema = z.object({
  ticket_id: z.string().min(1),
  commit_sha: z.string().min(1),
});

export type ReviewInput = z.infer<typeof ReviewInputSchema>;

// The output is the `review_analysis` envelope slot, reused from the canonical
// envelope schemas so the emit node stamps validated data.
export const ReviewOutputSchema = ReviewAnalysisSchema;

export type ReviewOutput = z.infer<typeof ReviewOutputSchema>;

// The tool surface this role consumes (names from the canonical list in
// lib/engine/seams/tools.ts). Review inspects the tracker, the spec, and the
// diff — it never writes.
// `write_todo` (ADR-0019) tracks the per-dimension review pass.
export const RoleTooling: { tools: readonly ToolName[] } = {
  tools: ["read_file", "search_files", "search_content", "inspect_git_diff", "write_todo", "context7_query"],
};

// Data-only registration payload for lib/engine/seams/skill-registry.ts. The
// `Skill` is built **in-module** so inference resolves the concrete I/O from
// the local schemas (zod v4 shapes don't infer across module boundaries); the
// registry registers this value unchanged; the runtime swaps the stub execute
// for the role-subgraph adapter at dispatch time (lib/engine/langgraph/skill-executors.ts).
export const reviewSkill = makeSkill({
  name: "review",
  inputSchema: ReviewInputSchema,
  outputSchema: ReviewOutputSchema,
  execute: stubExecute("review"),
});