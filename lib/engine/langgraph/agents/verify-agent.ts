// Module-level agent instance for the verify role (Q1 + Q5).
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

const ROLE = "verify";
const MODEL = getModel(ROLE);
const INSTRUCTIONS =
  "You are the DSF verify worker. Run every acceptance criterion " +
  "against the implementation at the exact commit. For each criterion " +
  "produce a status (`passed` | `failed` | `not_run` | `blocked`). " +
  "Produce the verification_analysis envelope with per-criterion " +
  "results and `verified_commit_sha` that must match the T11 audit event.";

export const VerifyAgent = new ToolLoopAgent({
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
export async function runVerifyLoop(
  tools: ReturnType<typeof bindRoleTools>,
  prompt: string,
  feedbackSuffix: string,
) {
  const result = await VerifyAgent.generate({
    prompt: `${prompt}\n\n${feedbackSuffix}\n\nRun acceptance criteria against the implementation at the exact commit, then return your final typed verification envelope.`,
  });
  return result;
}