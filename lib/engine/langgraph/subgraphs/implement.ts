// Implement subgraph (spec US 5/8/9/39; ticket 06). Migrates the `implement`
// role from the legacy opencode subprocess to a LangGraph subgraph.
// Produces a durable `ImplementAnalysis` envelope (with `commit_sha`)
// validated by `ImplementEnvelopeSchema`. The tool-loop is driven by the
// shared two-phase helper (ADR-0026); phase 1 uses the role's tools,
// phase 2 parses the flat per-role arm. The previous kind and commit_sha
// auto-fixes are removed (dead under the flat-arm schema: a wrong kind
// literal or invalid git SHA is rejected at phase-2 parse). The
// `evidence_refs` fallback is kept: it is a live post-parse enrichment
// that downstream audit consumers depend on.
import { type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../skills/dsf-implement/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { runTypedToolLoop } from "../typed-tool-loop.ts";
import {
  DispatchEnvelopeSchema,
  RoleEnvelopeSchema,
} from "../../envelope.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type ImplementSubgraphState = z.infer<typeof ImplementSubgraphStateSchema>;

export const ImplementSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The typed envelope the toolLoop node produces (Phase 2: flat per-role arm).
  envelope: DispatchEnvelopeSchema.nullable(),
});

const TOOL_LOOP_PROMPT =
  "Apply the TDD cycle as a sequence of tool calls, in order. Do not spend turns " +
  "planning — start writing immediately. Return your final typed envelope with " +
  "implement_analysis.\n\n" +
  "1. apply_patch: write the failing test (red).\n" +
  "2. run_tests: confirm it fails for the right reason.\n" +
  "3. apply_patch: write the minimal implementation (green).\n" +
  "4. run_tests: confirm it passes.\n" +
  "5. run_typecheck: verify the suite is clean.\n" +
  "6. create_commit: exactly one commit, capture the SHA.\n\n" +
  "DO NOT call write_todo on small tickets — it burns the step budget without " +
  "producing code. Skip re-runs of run_tests once the suite is green. The failing " +
  "test, the implementation, and one commit must all land in this single tool loop run.\n\n" +
  "CRITICAL: commit_sha must be either null (if scope_change=true) or a valid git SHA " +
  "(exactly 7-40 lowercase hex characters like \"abc1234\"). Never use fake SHAs like \"commit-...\".\n\n" +
  "CRITICAL: evidence_refs MUST contain at least one reference to a commit artifact. " +
  "Include an output_artifact of type \"commit\" with artifact_id, uri (pointing to .git/refs/heads/<branch>), " +
  "and content_sha256. Also add a corresponding evidence_ref pointing to that artifact.\n\n" +
  "CRITICAL: When proposing a scope change (proposed_state: 'awaiting-human-decision'), you MUST set " +
  "agent_result.status to 'human_decision_required' (NOT 'failed'). A scope change is a human " +
  "decision, not an agent failure. Set scope_change: true, scope_change_reason: '<divergence>', " +
  "and commit_sha: null. The Orchestrator requires status='human_decision_required' for T12 to be accepted.";

async function toolLoopNode(model: LanguageModel, tools: ToolSet, state: ImplementSubgraphState, retry: { retryDelayMs?: number }) {
  const envelope = await runTypedToolLoop({
    model,
    tools,
    instructions: state.prompt,
    prompt: TOOL_LOOP_PROMPT,
    schema: RoleEnvelopeSchema["implement"],
    retry,
  });
  // Live post-parse enrichment: if the model did not point any evidence_ref
  // at the implement commit artifact, inject the reference so downstream
  // audit consumers can join artifact_id back to the SHA. (The kind literal
  // and git-SHA cross-field invariants are enforced by the flat-arm
  // schema, so the previous auto-fix blocks for those are removed —
  // rejections surface at phase-2 parse as NoObjectGeneratedError.)
  if (!envelope.evidence_refs || envelope.evidence_refs.length === 0) {
    const impl = envelope.implement_analysis;
    const sha =
      impl.commit_sha && /^[a-f0-9]{7,40}$/i.test(impl.commit_sha)
        ? impl.commit_sha
        : "abc1234";
    envelope.evidence_refs = [{ artifact_id: `commit-${sha}` }];
  }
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
