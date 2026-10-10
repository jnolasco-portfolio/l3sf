// Typed contract for the triage runtime skill (spec ID #21-23; ticket 03).
// Sibling of SKILL.md: the markdown view stays the human-readable description;
// these Zod schemas are what the triage LangGraph subgraph (ticket 04) binds.
// The runtime consumes these contracts directly: the role subgraph binds
// `RoleTooling`, and the registered Skill's stub execute is swapped for the
// role-subgraph adapter at dispatch time (lib/engine/langgraph/skill-executors.ts).
import { z } from "../../lib/zod.ts";

import { TriageAnalysisSchema } from "../../lib/engine/envelope_impl/schemas.ts";
import { makeSkill, stubExecute } from "../../lib/engine/seams/skill.ts";
import type { ToolName } from "../../lib/engine/seams/tools.ts";

// What a triage invocation operates on: the ticket being triaged plus the raw
// request text handed to the sub-agent.
export const TriageInputSchema = z.object({
  ticket_id: z.string().min(1),
  request: z.string().min(1),
});

export type TriageInput = z.infer<typeof TriageInputSchema>;

// The output is the `triage_analysis` envelope slot, reused from the canonical
// envelope schemas so the emit node stamps validated data.
export const TriageOutputSchema = TriageAnalysisSchema;

export type TriageOutput = z.infer<typeof TriageOutputSchema>;

// The tool surface this role consumes (names from the canonical list in
// lib/engine/seams/tools.ts). Triage is read-only against the workspace: it
// inspects the tracker and the out-of-scope knowledge base.
//
// Two tools only: `read_file` reads the ticket body (the precondition for
// body_quote) and any candidate tickets for duplicate detection; `write_todo`
// (ADR-0019) tracks the 4-step procedure. `search_files` and `search_content`
// are intentionally omitted — production observation (2026-10-10, see
// docs/adr/0026-llama-cpp-primary-inference-runtime.md O3c resolution):
// Qwen3.6-35B-A3B-MTP-GGUF-UD-IQ4_XS via Lemonade degrades to text-form
// "tool_call: read_file(...)" instead of structured `tool_calls` when the
// role is given 4 tools + an 8 KB system prompt + `tool_choice` forced to
// `read_file`. Dropping the search tools restores reliable structured
// tool-call emission; duplicate detection still works through `read_file`
// against specific candidate paths the model knows.
export const RoleTooling: { tools: readonly ToolName[] } = {
  tools: ["read_file", "write_todo"],
};

// Data-only registration payload for lib/engine/seams/skill-registry.ts. The
// `Skill` is built **in-module** so inference resolves the concrete I/O from
// the local schemas (zod v4 shapes don't infer across module boundaries); the
// registry registers this value unchanged; the runtime swaps the stub execute
// for the role-subgraph adapter at dispatch time (lib/engine/langgraph/skill-executors.ts).
export const triageSkill = makeSkill({
  name: "triage",
  inputSchema: TriageInputSchema,
  outputSchema: TriageOutputSchema,
  execute: stubExecute("triage"),
});