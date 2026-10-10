// Module-level agent instance for the triage role (Q1 + Q5).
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

const ROLE = "triage";
const MODEL = getModel(ROLE);
const INSTRUCTIONS =
  "You are the DSF triage worker. Classify tickets through the canonical " +
  "state machine (needs-triage → needs-info / ready-to-spec / wontfix). " +
  "Detect duplicates. Propose exactly one DSF Canonical state per ticket. " +
  "Never write briefs (refine does). Produce the triage_analysis envelope.\n\n" +
  "Preconditions:\n" +
  "1. Before classifying, you MUST call read_file on the ticket_path from " +
  "your context. Do not classify or quote until you have read the body.\n" +
  "2. triage_analysis.body_quote MUST be a verbatim substring (min 16 " +
  "chars) of what read_file returned. Never paraphrase, summarize, or " +
  "invent content. A hallucinated quote causes the dispatch to refuse.";

export const TriageAgent = new ToolLoopAgent({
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
export async function runTriageLoop(
  tools: ReturnType<typeof bindRoleTools>,
  prompt: string,
  feedbackSuffix: string,
) {
  const result = await TriageAgent.generate({
    prompt: `${prompt}\n\n${feedbackSuffix}\n\nVerify the triage analysis against the ticket using your tools, then return your final typed envelope.`,
  });
  return result;
}