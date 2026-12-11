// Typed contract for the triage runtime skill (spec ID #21-23; ticket 03).
// The role prompt at lib/engine/langgraph/prompts/l3sf-triage.md is the single
// source of truth for the human-readable instructions; these Zod schemas are
// what the triage LangGraph subgraph (ticket 04) binds.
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
// inspects the tracker and the out-of-scope knowledge base. `write_todo`
// (ADR-0019) is included because the triage run has 3+ ordered steps (read
// body → scan duplicates → classify → verify quote); the prompt instructs
// the agent to track them. `write_todo` mutates session-local agent state,
// not the workspace, so it preserves the read-only invariant against the
// ticket repo.
//
// Production observation (2026-10-10): the four-tool set works reliably on
// Anthropic, OpenAI, Ornith-1.5-35B-A3B-GGUF-Q4_K_M, and other competent
// tool-calling routes. It does NOT work on the
// Qwen3.6-35B-A3B-MTP-GGUF-UD-IQ4_XS quantization via Lemonade — that route
// degrades to text-form tool invocations under the 8 KB role prompt. The
// inline-body corrective retry (lib/orchestrator-decide.ts) is the safety
// net for such routes; a route that cannot emit structured tool calls is not
// a reason to weaken the body_quote guard. Pinned by
// `tests/engine/langgraph/wired-tools.test.ts`.
export const RoleTooling: { tools: readonly ToolName[] } = {
  tools: ["read_file", "search_files", "search_content", "write_todo"],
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