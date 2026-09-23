// Review subgraph (spec US 5/8/9/39; ticket 07). Migrates the `review`
// role from the legacy opencode subprocess to a LangGraph subgraph.
// Produces a durable `ReviewAnalysis` envelope validated by
// `ReviewAnalysisSchema`.
import { generateText, ToolLoopAgent, type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../.opencode/skills/review/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { extractEnvelope } from "../../envelope.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import { DispatchEnvelopeSchema, ReviewAnalysisSchema } from "../../envelope.ts";
import { isTransientFailure, withTransientRetry } from "../transient-retry.ts";
import { isGitSha } from "../../../implement-analysis.ts";
import { formatBlockingFindings, hasBlockingFindings } from "../../../review-analysis.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { Envelope } from "../../envelope.ts";
import type { ExtractError } from "../../envelope_impl/extractor.ts";
import type { TransientRetryOptions } from "../transient-retry.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type ReviewSubgraphState = z.infer<typeof ReviewSubgraphStateSchema>;

export const ReviewSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  raw: z.string().nullable(),
  repair_feedback: z.string().nullable(),
  repair_attempts: z.number().int().min(0).default(0),
  envelope: DispatchEnvelopeSchema.nullable(),
  findings: z.array(z.any()).nullable().default(null),
  reviewed_commit_sha: z.string().nullable().refine(
    (v) => v === null || isGitSha(v),
    "must be null or a git commit SHA (7-40 hex characters)",
  ).default(null),
});

export interface ReviewSubgraphOptions {
  model?: LanguageModel;
  tools?: ToolSet;
  /** Per-call seam instances (Workspace/ArtifactStore/SkillRegistry) the
   *  role's tools close over. Absent → contract-only `roleTools` bindings. */
  toolDeps?: ToolDeps;
  /** Policy gate guarding the wired tool executes. */
  policyGate?: PolicyGate;
  retryBudget?: number;
  retryDelayMs?: number;
  checkpointer?: BaseCheckpointSaver;
}

const TOOL_LOOP_PROMPT =
  "Review the implementation commit's diff against the approved spec. Inspect " +
  "the diff, apply the review rubric (twelve dimensions), and emit a final " +
  "<agent_result> review envelope with findings array and verdict.";

function feedbackSuffix(state: ReviewSubgraphState): string {
  if (state.repair_feedback !== null) {
    return (
      "\n\nA previous emission failed extraction/validation:\n" +
      state.repair_feedback +
      "\nCorrect the reported issues (check `findings`, `reviewed_commit_sha`, `result` consistency) " +
      "and emit a corrected <agent_result> envelope."
    );
  }
  if (state.raw !== null) {
    return "\n\nFirst-pass draft from the plan step:\n" + state.raw;
  }
  return "";
}

async function planNode(
  model: LanguageModel,
  state: ReviewSubgraphState,
  retry: TransientRetryOptions,
) {
  const result = await withTransientRetry(
    () => generateText({
      model,
      system: state.prompt,
      prompt: "Draft the review analysis and prepare your <agent_result> envelope.",
    }),
    retry,
  );
  return { raw: result.text, repair_feedback: null, repair_attempts: 0 };
}

async function toolLoopNode(
  model: LanguageModel,
  tools: ToolSet,
  state: ReviewSubgraphState,
  retry: TransientRetryOptions,
) {
  const agent = new ToolLoopAgent({
    model,
    tools,
    instructions: state.prompt + feedbackSuffix(state),
  });
  const result = await withTransientRetry(
    () => agent.generate({ prompt: TOOL_LOOP_PROMPT }),
    retry,
  );
  return { raw: result.text };
}

function emitNode(state: ReviewSubgraphState) {
  const extracted = extractEnvelope(state.raw ?? "");
  if ("envelope" in extracted && extracted.envelope) {
    const envelope = extracted.envelope as Envelope;
    // Repair-node feedback for missing findings.
    const reviewAnalysis = (envelope as any).review_analysis;
    if (reviewAnalysis !== undefined && reviewAnalysis !== null) {
      const findings = reviewAnalysis.findings ?? [];
      const result = reviewAnalysis.result;
      // If findings are missing, inject repair feedback.
      if (!Array.isArray(findings)) {
        return {
          envelope: null,
          repair_feedback: "hasBlockingFindings regression: findings must be an array",
        };
      }
      // Check review consistency rules.
      if (result === "approved" && hasBlockingFindings(findings)) {
        return {
          envelope: null,
          repair_feedback: "hasBlockingFindings regression: approved result must have zero blocking findings",
        };
      }
      if (result === "changes_requested" && !hasBlockingFindings(findings)) {
        return {
          envelope: null,
          repair_feedback: "hasBlockingFindings regression: changes_requested requires at least one blocking finding",
        };
      }
      if (result === "human_decision_required" && hasBlockingFindings(findings)) {
        return {
          envelope: null,
          repair_feedback: "hasBlockingFindings regression: human_decision_required must have no blocking findings",
        };
      }
      // Verify commit SHA is present.
      const sha = reviewAnalysis.reviewed_commit_sha;
      if (sha === null || sha === undefined || !isGitSha(sha)) {
        return {
          envelope: null,
          repair_feedback: `invalidCommitSha: reviewed_commit_sha "${sha}" is not a valid 7-40 hex-character git SHA`,
        };
      }
    }
    return { envelope, repair_feedback: null };
  }
  if ("error" in extracted) {
    return {
      envelope: null,
      repair_feedback: formatExtractFailure(extracted.error),
    };
  }
  return { envelope: null, repair_feedback: "unknown extraction failure" };
}

function repairNode(state: ReviewSubgraphState) {
  return {
    repair_attempts: state.repair_attempts + 1,
    repair_feedback: state.repair_feedback,
  };
}

function giveUpNode(state: ReviewSubgraphState) {
  const refusalEnvelope: Envelope = {
    operation_id: state.operation_id,
    ticket_id: "unknown",
    agent: "dsf-review",
    status: "human_decision_required",
    proposed_state: "awaiting-human-decision",
    current_state_observed: "ready-for-review",
    reason: "review emission failed extraction/validation after repair budget",
    output_artifacts: [],
    evidence_refs: [],
    warnings: [state.repair_feedback ?? "emission failed validation"],
    errors: [],
    created_at: new Date().toISOString(),
    kind: "review",
    review_analysis: {
      result: "human_decision_required",
      reviewed_commit_sha: "0000000000000000000000000000000000000000",
      findings: [
        {
          finding_id: "REFUSAL-01",
          dimension: "scope compliance",
          severity: "informational",
          file: "unknown",
          location: "unknown",
          description: "Review could not be completed due to emission failure",
          impact: "low",
          recommendation: "Re-run the review agent",
        },
      ],
      reason: "review emission failed extraction/validation after repair budget",
    },
  } as Envelope;
  return { envelope: refusalEnvelope };
}

function formatExtractFailure(error: ExtractError): string {
  switch (error.code) {
    case "ENVELOPE_NOT_FOUND":
      return `no <agent_result> envelope found in the emission: ${error.reason}`;
    case "ENVELOPE_MALFORMED_JSON":
      return `the emitted JSON was malformed: ${error.reason}`;
    case "ENVELOPE_VALIDATION_FAILED":
      return `the emitted envelope failed validation: ${error.reason}`;
    case "RATE_LIMITED":
      return `the emission carried a rate-limit banner: ${error.reason}`;
    default:
      return `extraction failed: ${String(error)}`;
  }
}

export function buildReviewSubgraph(options: ReviewSubgraphOptions = {}) {
  const model = options.model ?? getModel("review");
  const tools =
    options.tools ??
    (options.toolDeps !== undefined
      ? bindRoleTools("review", options.toolDeps, options.policyGate)
      : roleTools);
  const retryBudget = options.retryBudget ?? 2;
const checkpointer = options.checkpointer;
    const retryOptions = { retryDelayMs: options.retryDelayMs ?? 5_000 };

  return new StateGraph({ state: ReviewSubgraphStateSchema })
    .addNode("plan", (state) => planNode(model, state, retryOptions))
    .addNode("toolLoop", (state) => toolLoopNode(model, tools, state, retryOptions))
    .addNode("emit", (state) => emitNode(state))
    .addNode("repair", (state) => repairNode(state))
    .addNode("give_up", (state) => giveUpNode(state))
    .addEdge(START, "plan")
    .addEdge("plan", "toolLoop")
    .addEdge("toolLoop", "emit")
    .addConditionalEdges(
      "emit",
      (state) => routeAfterEmit(state, retryBudget),
      {
        end: END,
        repair: "repair",
        give_up: "give_up",
      },
    )
    .addEdge("repair", "toolLoop")
    .addEdge("give_up", END)
    .compile(checkpointer ? { checkpointer } : undefined);
}

function routeAfterEmit(
  state: ReviewSubgraphState,
  retryBudget: number,
): "end" | "repair" | "give_up" {
  if (state.envelope !== null) return "end";
  return state.repair_attempts < retryBudget ? "repair" : "give_up";
}
