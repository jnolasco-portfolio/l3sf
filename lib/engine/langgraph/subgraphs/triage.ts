// Triage subgraph (spec US 5/8/9/39; ticket 04). Implements the per-role
// skeleton `tool-loop → emit` (Phase 2: plan/repair/give-up nodes removed):

import { ToolLoopAgent, Output, type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../skills/dsf-triage/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { DispatchEnvelopeSchema } from "../../envelope.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import { withTransientRetry } from "../transient-retry.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type TriageSubgraphState = z.infer<typeof TriageSubgraphStateSchema>;

export const TriageSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The typed envelope the toolLoop node produces (Phase 2: Output.object).
  // Null until toolLoop completes; if toolLoop emitted invalid output, the
  // node throws and the subgraph does not proceed to emit.
  envelope: DispatchEnvelopeSchema.nullable(),
});

/**
 * The tool-loop user prompt. The model generates the final typed envelope
 * directly via Output.object({ schema: DispatchEnvelopeSchema }).
 */
const TOOL_LOOP_USER_PROMPT =
  "Verify the triage analysis against the ticket using your tools, then " +
  "return your final typed envelope object.\n\n" +
  "CRITICAL: proposed_state must be exactly one of: \"needs-info\", \"ready-to-spec\", or \"wontfix\". Never return an empty string.";

async function toolLoopNode(model: LanguageModel, tools: ToolSet, state: TriageSubgraphState, retry: { retryDelayMs?: number }) {
  const agent = new ToolLoopAgent({
    model,
    tools,
    instructions: state.prompt,
    output: Output.object({ schema: DispatchEnvelopeSchema }),
  });
  const result = await withTransientRetry(
    () => agent.generate({ prompt: TOOL_LOOP_USER_PROMPT }),
    retry,
  );
  // Phase 2: Output.object() gives us a typed, validated DispatchEnvelope
  // directly — no <agent_result> parsing, no repair loop.
  return { envelope: result.output };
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
