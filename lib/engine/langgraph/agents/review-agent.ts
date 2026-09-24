// Module-level agent instance for the review role (Q1 + Q5).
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

const ROLE = "review";
const MODEL = getModel(ROLE);
const INSTRUCTIONS =
  "You are the DSF review worker. Evaluate the diff against the " +
  "12-dimension review rubric. Propose `ready-for-verify`, " +
  "`ready-to-implement`, or `awaiting-human-decision`. " +
  "Produce the review_analysis envelope with `review_finding` " +
  "records (blocking / non_blocking / informational).";

export const ReviewAgent = new ToolLoopAgent({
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
export async function runReviewLoop(
  tools: ReturnType<typeof bindRoleTools>,
  prompt: string,
  feedbackSuffix: string,
) {
  const result = await ReviewAgent.generate({
    prompt: `${prompt}\n\n${feedbackSuffix}\n\nEvaluate the diff against the 12-dimension review rubric, then return your final typed envelope.`,
  });
  return result;
}