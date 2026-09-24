// Module-level agent instance for the implement role (Q1 + Q5).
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

const ROLE = "implement";
const MODEL = getModel(ROLE);
const INSTRUCTIONS =
  "You are the DSF implement worker. Apply the TDD cycle to implement the " +
  "approved spec: write a failing test, run it, apply the minimal patch, " +
  "re-run until green, then commit exactly one change. Validate " +
  "`commit_sha` (7-40 hex characters) and `scope_change` consistency. " +
  "Produce the implement_analysis envelope.";

export const ImplementAgent = new ToolLoopAgent({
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
export async function runImplementLoop(
  tools: ReturnType<typeof bindRoleTools>,
  prompt: string,
  feedbackSuffix: string,
) {
  const result = await ImplementAgent.generate({
    prompt: `${prompt}\n\n${feedbackSuffix}\n\nApply the TDD cycle to implement the approved spec, then commit exactly one change and return your final typed envelope with implement_analysis.`,
  });
  return result;
}