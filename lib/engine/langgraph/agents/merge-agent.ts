// Module-level agent instance for the merge role (Q1 + Q5).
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

const ROLE = "merge";
const MODEL = getModel(ROLE);
const INSTRUCTIONS =
  "You are the DSF merge worker. Re-read the audit trail to pin the " +
  "T11 commit and approvals, validate merge guards, and emit the " +
  "merge_analysis. Propose `done` (T28) or " +
  "`awaiting-human-decision` (T29). Ensure `approved_commit_sha` equals T11.";

export const MergeAgent = new ToolLoopAgent({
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
export async function runMergeLoop(
  tools: ReturnType<typeof bindRoleTools>,
  prompt: string,
  feedbackSuffix: string,
) {
  const result = await MergeAgent.generate({
    prompt: `${prompt}\n\n${feedbackSuffix}\n\nRe-read audit trail to pin T11 commit + approvals, validate merge guards, then return your final typed merge envelope.`,
  });
  return result;
}