// Verify subgraph (spec ID #14; ticket 08). Migrates the `verify`
// role from the legacy opencode subprocess to a LangGraph subgraph.
// Produces a durable `VerificationAnalysis` envelope validated by
// `VerificationAnalysisSchema`.
import { ToolLoopAgent, Output, type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../skills/verify/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { DispatchEnvelopeSchema } from "../../envelope.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import { withTransientRetry } from "../transient-retry.ts";
import { validateVerificationAnalysis } from "../../../verify-analysis.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type VerifySubgraphState = z.infer<typeof VerifySubgraphStateSchema>;

export const VerifySubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The typed envelope the toolLoop node produces (Phase 2).
  envelope: DispatchEnvelopeSchema.nullable(),
});

const TOOL_LOOP_PROMPT =
  "Verify the implementation commit against the acceptance criteria. Run the " +
  "criterion commands (run_tests, run_typecheck, read_artifact), record per-" +
  "criterion status (passed | failed | not_run | blocked), and return your final typed envelope.";

async function toolLoopNode(model: LanguageModel, tools: ToolSet, state: VerifySubgraphState, retry: { retryDelayMs?: number }) {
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
  // Phase 2 cross-field port: Output.object enforces structure; the verify
  // contract (ticket 08 — passed ⇒ every criterion passed; failed ⇒ ≥1 failed;
  // blocked ⇒ no failed, ≥1 not_run/blocked) is enforced here via the shared
  // analysis validator. A violation throws and the dispatch refuses.
  if (envelope.kind !== "verify") {
    throw new Error(
      `verify tool loop must return a kind: "verify" envelope, got kind: "${envelope.kind}"`,
    );
  }
  const check = validateVerificationAnalysis(envelope.verification_analysis);
  if (!check.ok) {
    throw new Error(
      "verify envelope failed the verification contract: " +
        check.issues.map((i) => `${i.path}: ${i.message}`).join("; "),
    );
  }
  return { envelope };
}

export interface VerifySubgraphOptions {
  model?: LanguageModel;
  tools?: ToolSet;
  toolDeps?: ToolDeps;
  policyGate?: PolicyGate;
  retryDelayMs?: number;
  checkpointer?: BaseCheckpointSaver;
}

export function buildVerifySubgraph(options: VerifySubgraphOptions = {}) {
  const model = options.model ?? getModel("verify");
  const tools =
    options.tools ??
    (options.toolDeps !== undefined
      ? bindRoleTools("verify", options.toolDeps, options.policyGate)
      : roleTools);
  const checkpointer = options.checkpointer;
  const retryOptions = { retryDelayMs: options.retryDelayMs ?? 5_000 };

  return new StateGraph({ state: VerifySubgraphStateSchema })
    .addNode("toolLoop", (state) => toolLoopNode(model, tools, state, retryOptions))
    .addNode("emit", (state) => ({ envelope: state.envelope }))
    .addEdge(START, "toolLoop")
    .addEdge("toolLoop", "emit")
    .addEdge("emit", END)
    .compile(checkpointer ? { checkpointer } : undefined);
}
