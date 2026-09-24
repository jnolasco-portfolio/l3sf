// Review subgraph (spec US 5/8/9/39; ticket 07). Migrates the `review`
// role from the legacy opencode subprocess to a LangGraph subgraph.
// Produces a durable `ReviewAnalysis` envelope validated by
// `ReviewAnalysisSchema`.
import { ToolLoopAgent, Output, type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../skills/review/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { DispatchEnvelopeSchema } from "../../envelope.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import { withTransientRetry } from "../transient-retry.ts";
import { validateReviewAnalysis } from "../../../review-analysis.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type ReviewSubgraphState = z.infer<typeof ReviewSubgraphStateSchema>;

export const ReviewSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The typed envelope the toolLoop node produces (Phase 2).
  envelope: DispatchEnvelopeSchema.nullable(),
});

const TOOL_LOOP_PROMPT =
  "Review the implementation commit's diff against the approved spec. Inspect " +
  "the diff, apply the review rubric (twelve dimensions), and return your final typed envelope.";

async function toolLoopNode(model: LanguageModel, tools: ToolSet, state: ReviewSubgraphState, retry: { retryDelayMs?: number }) {
  const agent = new ToolLoopAgent({
    model,
    tools,
    instructions: state.prompt,
    output: Output.object({ schema: DispatchEnvelopeSchema }),
  });
  const result = await withTransientRetry(
    () => agent.generate({ prompt: TOOL_LOOP_PROMPT }),
    retry,
  );
  const envelope = result.output;
  // Phase 2 cross-field port: Output.object enforces structure; the review
  // contract (spec ID #23 — approved ⇒ no blocking findings, changes_requested
  // ⇒ ≥1 blocking, human_decision_required ⇒ no blocking) is enforced here via
  // the shared analysis validator. A violation throws and the dispatch refuses.
  if (envelope.kind !== "review") {
    throw new Error(
      `review tool loop must return a kind: "review" envelope, got kind: "${envelope.kind}"`,
    );
  }
  const check = validateReviewAnalysis(envelope.review_analysis);
  if (!check.ok) {
    throw new Error(
      "review envelope failed the review contract: " +
        check.issues.map((i) => `${i.path}: ${i.message}`).join("; "),
    );
  }
  return { envelope };
}

export interface ReviewSubgraphOptions {
  model?: LanguageModel;
  tools?: ToolSet;
  toolDeps?: ToolDeps;
  policyGate?: PolicyGate;
  retryDelayMs?: number;
  checkpointer?: BaseCheckpointSaver;
}

export function buildReviewSubgraph(options: ReviewSubgraphOptions = {}) {
  const model = options.model ?? getModel("review");
  const tools =
    options.tools ??
    (options.toolDeps !== undefined
      ? bindRoleTools("review", options.toolDeps, options.policyGate)
      : roleTools);
  const checkpointer = options.checkpointer;
  const retryOptions = { retryDelayMs: options.retryDelayMs ?? 5_000 };

  return new StateGraph({ state: ReviewSubgraphStateSchema })
    .addNode("toolLoop", (state) => toolLoopNode(model, tools, state, retryOptions))
    .addNode("emit", (state) => ({ envelope: state.envelope }))
    .addEdge(START, "toolLoop")
    .addEdge("toolLoop", "emit")
    .addEdge("emit", END)
    .compile(checkpointer ? { checkpointer } : undefined);
}
