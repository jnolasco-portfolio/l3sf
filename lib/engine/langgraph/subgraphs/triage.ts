// Triage subgraph (spec US 5/8/9/39; ticket 04). Implements the per-role
// skeleton `tool-loop → emit` driven by the shared two-phase typed tool loop
// (ADR-0026). Phase 1 runs the role's tool loop with no `output`; phase 2
// parses the final envelope against the flat per-role `TriageEnvelopeSchema`
// (no union on the wire — llama.cpp can serve both phases).
import { type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../skills/dsf-triage/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { runTypedToolLoop } from "../typed-tool-loop.ts";
import {
  DispatchEnvelopeSchema,
  RoleEnvelopeSchema,
} from "../../envelope.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type TriageSubgraphState = z.infer<typeof TriageSubgraphStateSchema>;

export const TriageSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The typed envelope the toolLoop node produces (Phase 2: flat per-role
  // arm). Null until toolLoop completes; if toolLoop emitted invalid output,
  // the node throws and the subgraph does not proceed to emit. The state
  // type is the union (downstream consumers read it as such); the flat arm
  // is assignable to the union.
  envelope: DispatchEnvelopeSchema.nullable(),
});

/**
 * The tool-loop user prompt. Phase 1 runs the agent with this prompt and
 * the role's tools; phase 2 re-prompts the model to emit the final typed
 * envelope as a single flat JSON object.
 *
 * Steps 1 and 3 reinforce the read-first precondition and the verbatim
 * body_quote rule (F1 of the triage-hallucination fix). They mirror the
 * role-prompt body so the rule appears in BOTH the system message and the
 * user prompt — Qwen-class models compress procedural steps buried in a
 * long role prompt, so the same rule restated at the end of the user
 * prompt closes that gap. F2 (orchestrator-decide.ts step 9a) catches
 * hallucinations and re-dispatches with the body content inlined in the
 * corrective prompt, so a model that cannot reliably call read_file
 * still produces a verbatim body_quote on the second attempt.
 */
const TOOL_LOOP_USER_PROMPT =
  "Step 1 (precondition): call read_file on the ticket_path from your " +
  "context. You may not classify or quote until you have read the body.\n" +
  "Step 2: classify per the role procedure; fill classification + " +
  "duplicate_analysis.\n" +
  "Step 3: triage_analysis.body_quote MUST be a verbatim substring (min " +
  "16 chars) of what read_file returned. Never paraphrase or invent " +
  "content.\n" +
  "Step 4: return your final typed envelope object.\n\n" +
  "Recovery: if your body_quote does not match the ticket body, the " +
  "dispatch will re-invoke you once with a corrective prompt that names " +
  "the ticket_path and tells you to call read_file again. That is the " +
  "only retry — a second mismatch becomes a terminal refusal.\n\n" +
  "CRITICAL: proposed_state must be exactly one of: \"needs-info\", " +
  "\"ready-to-spec\", or \"wontfix\". Never return an empty string.";

async function toolLoopNode(model: LanguageModel, tools: ToolSet, state: TriageSubgraphState, retry: { retryDelayMs?: number }) {
  const envelope = await runTypedToolLoop({
    model,
    tools,
    instructions: state.prompt,
    prompt: TOOL_LOOP_USER_PROMPT,
    schema: RoleEnvelopeSchema["triage"],
    retry,
  });
  return { envelope };
}

export interface TriageSubgraphOptions {
  model?: LanguageModel;
  tools?: ToolSet;
  /** Per-call seam instances (Workspace/ArtifactStore/SkillRegistry) the
   *  role's tools close over. Absent → contract-only `roleTools` bindings. */
  toolDeps?: ToolDeps;
  /** Policy gate guarding the wired tool executes (workspace ops still
   *  assert their own gate; this layers the tool-level guard). */
  policyGate?: PolicyGate;
  retryDelayMs?: number;
  checkpointer?: BaseCheckpointSaver;
}

export function buildTriageSubgraph(options: TriageSubgraphOptions = {}) {
  const model = options.model ?? getModel("triage");
  const tools =
    options.tools ??
    (options.toolDeps !== undefined
      ? bindRoleTools("triage", options.toolDeps, options.policyGate)
      : roleTools);
  const checkpointer = options.checkpointer;
  const retryOptions = { retryDelayMs: options.retryDelayMs ?? 5_000 };

  return new StateGraph({ state: TriageSubgraphStateSchema })
    .addNode("toolLoop", (state) => toolLoopNode(model, tools, state, retryOptions))
    .addNode("emit", (state) => ({ envelope: state.envelope }))
    .addEdge(START, "toolLoop")
    .addEdge("toolLoop", "emit")
    .addEdge("emit", END)
    .compile(checkpointer ? { checkpointer } : undefined);
}
