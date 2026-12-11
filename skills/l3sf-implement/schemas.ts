// Typed contract for the implement runtime skill (spec ID #21-23; ticket 03).
// The role prompt at lib/engine/langgraph/prompts/l3sf-implement.md is the
// single source of truth for the human-readable instructions; these Zod
// schemas are what the implement LangGraph subgraph (ticket 06) binds.
// The runtime consumes these contracts directly: the role subgraph binds
// `RoleTooling`, and the registered Skill's stub execute is swapped for the
// role-subgraph adapter at dispatch time
// (lib/engine/langgraph/skill-executors.ts).
import { z } from "../../lib/zod.ts";

import { ImplementAnalysisSchema } from "../../lib/engine/envelope_impl/schemas.ts";
import { makeSkill, stubExecute } from "../../lib/engine/seams/skill.ts";
import type { ToolName } from "../../lib/engine/seams/tools.ts";

// What an implement invocation operates on: the ticket (whose state machine
// the subgraph drives) and the approved spec path it builds against.
export const ImplementInputSchema = z.object({
  ticket_id: z.string().min(1),
  spec_path: z.string().min(1),
});

export type ImplementInput = z.infer<typeof ImplementInputSchema>;

// The output is the `implement_analysis` envelope slot, reused from the
// canonical envelope schemas so the emit node stamps validated data.
export const ImplementOutputSchema = ImplementAnalysisSchema;

export type ImplementOutput = z.infer<typeof ImplementOutputSchema>;

// The tool surface this role consumes (names from the canonical list in
// lib/engine/seams/tools.ts). Implement reads, patches, runs the gate
// commands, inspects the diff, and lands exactly one commit.
// `write_todo` (ADR-0019) tracks the TDD cycle: red → green → verify →
// commit → emit.
export const RoleTooling: { tools: readonly ToolName[] } = {
  tools: [
    "read_file",
    "search_files",
    "search_content",
    "apply_patch",
    "edit_file",
    "write_file",
    "append_audit",
    "run_tests",
    "run_typecheck",
    "run_command",
    "inspect_git_diff",
    "git_status",
    "create_commit",
    "write_todo",
    "context7_query",
  ],
};

// Data-only registration payload for lib/engine/seams/skill-registry.ts. The
// `Skill` is built **in-module** so inference resolves the concrete I/O from
// the local schemas (zod v4 shapes don't infer across module boundaries); the
// registry registers this value unchanged; the runtime swaps the stub execute
// for the role-subgraph adapter at dispatch time (lib/engine/langgraph/skill-executors.ts).
export const implementSkill = makeSkill({
  name: "implement",
  inputSchema: ImplementInputSchema,
  outputSchema: ImplementOutputSchema,
  execute: stubExecute("implement"),
});