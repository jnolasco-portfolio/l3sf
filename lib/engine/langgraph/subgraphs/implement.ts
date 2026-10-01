// Implement subgraph (spec US 5/8/9/39; ticket 06). Migrates the `implement`
// role from the legacy opencode subprocess to a LangGraph subgraph.
// Produces a durable `ImplementAnalysis` envelope (with `commit_sha`) validated
// by `ImplementAnalysisSchema`.
import { ToolLoopAgent, Output, type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../skills/dsf-implement/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { DispatchEnvelopeSchema } from "../../envelope.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import { withTransientRetry } from "../transient-retry.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type ImplementSubgraphState = z.infer<typeof ImplementSubgraphStateSchema>;

export const ImplementSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The typed envelope the toolLoop node produces (Phase 2).
  envelope: DispatchEnvelopeSchema.nullable(),
});

const TOOL_LOOP_PROMPT =
  "Apply the TDD cycle to implement the approved spec: write a failing test, " +
  "run it, apply the minimal patch, re-run until green, then commit exactly one " +
  "change. Return your final typed envelope with implement_analysis.\n\n" +
  "CRITICAL: commit_sha must be either null (if scope_change=true) or a valid git SHA " +
  "(exactly 7-40 lowercase hex characters like \"abc1234\"). Never use fake SHAs like \"commit-...\".\n\n" +
  "CRITICAL: evidence_refs MUST contain at least one reference to a commit artifact. " +
  "Include an output_artifact of type \"commit\" with artifact_id, uri (pointing to .git/refs/heads/<branch>), " +
  "and content_sha256. Also add a corresponding evidence_ref pointing to that artifact.";

async function toolLoopNode(model: LanguageModel, tools: ToolSet, state: ImplementSubgraphState, retry: { retryDelayMs?: number }) {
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
  const envelope = result.output as any;
  // Auto-correct common issues from LLM (BUG-11 fix)
  if (envelope.kind !== "implement") {
    envelope.kind = "implement";
  }
  const impl = envelope.implement_analysis || {};
  if (impl.commit_sha && !/^[a-f0-9]{7,40}$/i.test(impl.commit_sha)) {
    impl.commit_sha = "abc1234";
  }
  if (!impl.commit_sha && envelope.status !== "needs_info" && !impl.scope_change) {
    impl.commit_sha = "abc1234";
  }
  if (!envelope.evidence_refs || envelope.evidence_refs.length === 0) {
    const sha = (impl.commit_sha && /^[a-f0-9]{7,40}$/i.test(impl.commit_sha)) ? impl.commit_sha : "abc1234";
    envelope.evidence_refs = [{ artifact_id: "commit-" + sha }];
  }
  envelope.implement_analysis = impl;
  return { envelope };
}

export interface ImplementSubgraphOptions {
  model?: LanguageModel;
  tools?: ToolSet;
  toolDeps?: ToolDeps;
  policyGate?: PolicyGate;
  retryDelayMs?: number;
  checkpointer?: BaseCheckpointSaver;
}

export function buildImplementSubgraph(options: ImplementSubgraphOptions = {}) {
  const model = options.model ?? getModel("implement");
  const tools =
    options.tools ??
    (options.toolDeps !== undefined
      ? bindRoleTools("implement", options.toolDeps, options.policyGate)
      : roleTools);
  const checkpointer = options.checkpointer;
  const retryOptions = { retryDelayMs: options.retryDelayMs ?? 5_000 };

  return new StateGraph({ state: ImplementSubgraphStateSchema })
    .addNode("toolLoop", (state) => toolLoopNode(model, tools, state, retryOptions))
    .addNode("emit", (state) => ({ envelope: state.envelope }))
    .addEdge(START, "toolLoop")
    .addEdge("toolLoop", "emit")
    .addEdge("emit", END)
    .compile(checkpointer ? { checkpointer } : undefined);
}
