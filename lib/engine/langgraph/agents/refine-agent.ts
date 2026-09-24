// Module-level agent instance for the refine role (Q1 + Q5).
// Defined once, reused across calls. Instructions set at construction;
// per-call prompt overrides via `generate()`.
//
// Lifecycle callbacks: onStepEnd → telemetry sink, onEnd → flush.
// Matches AI SDK v7 pattern for reusable ToolLoopAgent definitions.

import { ToolLoopAgent } from "ai";
import { getModel } from "../../../ai/provider";
import { bindRoleTools } from "../role-tools";
import { agentTelemetry } from "./agent-base";
import type { ToolDeps } from "../../seams/tools";

const ROLE = "refine";
const MODEL = getModel(ROLE);
const INSTRUCTIONS =
  "You are the DSF refine worker. Produce a durable versioned spec " +
  "(`spec.md`) from the ticket. Propose `spec-awaiting-human` or " +
  "`needs-info`. Use the 15-section spec template. Stamp " +
  "`spec_version` and `acceptance_criteria_version`. " +
  "Produce the refine_analysis envelope.";

export const RefineAgent = new ToolLoopAgent({
  model: MODEL,
  instructions: INSTRUCTIONS,
  tools: bindRoleTools(ROLE, {} as ToolDeps),
  onStepEnd({ stepNumber, usage, finishReason }) {
    agentTelemetry.getSink().recordStep({
      role: ROLE,
      stepNumber,
      usage: usage ? {
        totalTokens: usage.inputTokens ?? 0,
        promptTokens: usage.inputTokens ?? 0,
        completionTokens: usage.inputTokens ?? 0,
      } : undefined,
      finishReason,
    });
  },
  onEnd({ steps }) {
    void steps;
  },
});

/** Per-call invocation: pass role-specific tools and state.prompt. */
export async function runRefineLoop(
  tools: ReturnType<typeof bindRoleTools>,
  prompt: string,
  feedbackSuffix: string,
) {
  const result = await RefineAgent.generate({
    prompt: `${prompt}\n\n${feedbackSuffix}\n\nRead the feature spec, refine it, write the spec sidecar file, and return your final typed envelope.`,
  });
  return result;
}