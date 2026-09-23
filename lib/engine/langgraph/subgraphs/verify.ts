// Verify subgraph (spec ID #14; ticket 08). Migrates the `verify`
// role from the legacy opencode subprocess to a LangGraph subgraph.
// Produces a durable `VerificationAnalysis` envelope validated by
// `VerificationAnalysisSchema`.
import { generateText, ToolLoopAgent, type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../.opencode/skills/verify/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { extractEnvelope } from "../../envelope.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import { DispatchEnvelopeSchema, VerificationAnalysisSchema } from "../../envelope.ts";
import { withTransientRetry } from "../transient-retry.ts";
import { isGitSha } from "../../../implement-analysis.ts";
import {
  ACCEPTANCE_CRITERION_STATUSES,
  allCriteriaPassed,
  failingCriteria,
  formatFailingCriteria,
  unverifiedCriteria,
} from "../../../verify-analysis.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { AcceptanceCriterionResult } from "../../../verify-analysis.ts";
import type { Envelope } from "../../envelope.ts";
import type { ExtractError } from "../../envelope_impl/extractor.ts";
import type { TransientRetryOptions } from "../transient-retry.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type VerifySubgraphState = z.infer<typeof VerifySubgraphStateSchema>;

export const VerifySubgraphStateSchema = BaseSubgraphStateSchema.extend({
  raw: z.string().nullable(),
  repair_feedback: z.string().nullable(),
  repair_attempts: z.number().int().min(0).default(0),
  envelope: DispatchEnvelopeSchema.nullable(),
  criteria: z.array(z.any()).nullable().default(null),
  verified_commit_sha: z.string().nullable().refine(
    (v) => v === null || isGitSha(v),
    "must be null or a git commit SHA (7-40 hex characters)",
  ).default(null),
});

export interface VerifySubgraphOptions {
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
  "Verify the implementation commit against the acceptance criteria. Run the " +
  "criterion commands (run_tests, run_typecheck, read_artifact), record per-" +
  "criterion status (passed | failed | not_run | blocked), and emit a final " +
  "<agent_result> verify envelope with `verification_analysis` and a verdict " +
  "of passed | failed | blocked.";

function feedbackSuffix(state: VerifySubgraphState): string {
  if (state.repair_feedback !== null) {
    return (
      "\n\nA previous emission failed extraction/validation:\n" +
      state.repair_feedback +
      "\nCorrect the reported issues (check `acceptance_criteria_results[*].status`, " +
      "`commit_sha`, `result` consistency) and emit a corrected <agent_result> envelope."
    );
  }
  if (state.raw !== null) {
    return "\n\nFirst-pass draft from the plan step:\n" + state.raw;
  }
  return "";
}

async function planNode(
  model: LanguageModel,
  state: VerifySubgraphState,
  retry: TransientRetryOptions,
) {
  const result = await withTransientRetry(
    () => generateText({
      model,
      system: state.prompt,
      prompt: "Draft the verification analysis and prepare your <agent_result> envelope.",
    }),
    retry,
  );
  return { raw: result.text, repair_feedback: null, repair_attempts: 0 };
}

async function toolLoopNode(
  model: LanguageModel,
  tools: ToolSet,
  state: VerifySubgraphState,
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

function validateCriterionStatuses(
  results: readonly unknown[],
): { ok: true; results: AcceptanceCriterionResult[] } | { ok: false; issues: string[] } {
  const issues: string[] = [];
  const okResults: AcceptanceCriterionResult[] = [];
  if (!Array.isArray(results)) {
    return { ok: false, issues: ["acceptance_criteria_results must be an array"] };
  }
  results.forEach((r, idx) => {
    if (typeof r !== "object" || r === null) {
      issues.push(`acceptance_criteria_results[${idx}] must be an object`);
      return;
    }
    const obj = r as Record<string, unknown>;
    if (typeof obj["criterion_id"] !== "string" || obj["criterion_id"].trim().length === 0) {
      issues.push(`acceptance_criteria_results[${idx}].criterion_id must be a non-empty string`);
    }
    if (typeof obj["status"] !== "string" ||
        !(ACCEPTANCE_CRITERION_STATUSES as readonly string[]).includes(obj["status"])) {
      issues.push(
        `acceptance_criteria_results[${idx}].status must be one of ` +
        `${ACCEPTANCE_CRITERION_STATUSES.join(" | ")}`,
      );
    }
    if (!Array.isArray(obj["evidence_refs"])) {
      issues.push(`acceptance_criteria_results[${idx}].evidence_refs must be an array`);
    }
    if (typeof obj["notes"] !== "string") {
      issues.push(`acceptance_criteria_results[${idx}].notes must be a string`);
    }
    okResults.push(obj as unknown as AcceptanceCriterionResult);
  });
  return issues.length === 0
    ? { ok: true, results: okResults }
    : { ok: false, issues };
}

function emitNode(state: VerifySubgraphState) {
  const extracted = extractEnvelope(state.raw ?? "");
  if ("envelope" in extracted && extracted.envelope) {
    const envelope = extracted.envelope as Envelope;
    const verification = (envelope as any).verification_analysis;
    if (verification !== undefined && verification !== null) {
      // Validate per-criterion status.
      const statusCheck = validateCriterionStatuses(
        verification.acceptance_criteria_results,
      );
      if (!statusCheck.ok) {
        return {
          envelope: null,
          repair_feedback:
            "missing per-criterion status: " + statusCheck.issues.join("; "),
        };
      }
      const results = statusCheck.results;
      // Validate commit SHA.
      const sha = verification.commit_sha;
      if (typeof sha !== "string" || !isGitSha(sha)) {
        return {
          envelope: null,
          repair_feedback: `invalidCommitSha: commit_sha "${sha}" is not a valid 7-40 hex-character git SHA`,
        };
      }
      // Consistency between result and per-criterion statuses.
      const verdict = verification.result;
      const hasFailed = failingCriteria(results).length > 0;
      const hasUnverified = unverifiedCriteria(results).length > 0;
      if (verdict === "passed" && !allCriteriaPassed(results)) {
        return {
          envelope: null,
          repair_feedback:
            "result/criteria regression: 'passed' requires every criterion to be 'passed'",
        };
      }
      if (verdict === "failed" && !hasFailed) {
        return {
          envelope: null,
          repair_feedback:
            "result/criteria regression: 'failed' requires at least one 'failed' criterion",
        };
      }
      if (verdict === "blocked" && hasFailed) {
        return {
          envelope: null,
          repair_feedback:
            "result/criteria regression: 'blocked' forbids any 'failed' criterion " +
            "(product failures route via T21, not T23)",
        };
      }
      if (verdict === "blocked" && !hasUnverified) {
        return {
          envelope: null,
          repair_feedback:
            "result/criteria regression: 'blocked' requires at least one " +
            "'not_run' or 'blocked' criterion so a human decision is grounded",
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

function repairNode(state: VerifySubgraphState) {
  return {
    repair_attempts: state.repair_attempts + 1,
    repair_feedback: state.repair_feedback,
  };
}

function giveUpNode(state: VerifySubgraphState) {
  const refusalEnvelope: Envelope = {
    operation_id: state.operation_id,
    ticket_id: "unknown",
    agent: "dsf-verify",
    status: "failed",
    proposed_state: "awaiting-human-decision",
    current_state_observed: "ready-for-verify",
    reason: "verify emission failed extraction/validation after repair budget",
    output_artifacts: [],
    evidence_refs: [],
    warnings: [state.repair_feedback ?? "emission failed validation"],
    errors: [],
    created_at: new Date().toISOString(),
    kind: "verify",
    verification_analysis: {
      commit_sha: "0000000000000000000000000000000000000000",
      acceptance_criteria_results: [
        {
          criterion_id: "REFUSAL-01",
          status: "blocked",
          evidence_refs: [],
          notes: "Verification could not be completed due to emission failure",
        },
      ],
      commands_run: [],
      environment: {
        operating_system: "unknown",
        runtime_versions: {},
        dependency_lock_hash: null,
      },
      result: "blocked",
    },
  } as unknown as Envelope;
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

export function buildVerifySubgraph(options: VerifySubgraphOptions = {}) {
  const model = options.model ?? getModel("verify");
  const tools =
    options.tools ??
    (options.toolDeps !== undefined
      ? bindRoleTools("verify", options.toolDeps, options.policyGate)
      : roleTools);
  const retryBudget = options.retryBudget ?? 2;
const checkpointer = options.checkpointer;
    const retryOptions = { retryDelayMs: options.retryDelayMs ?? 5_000 };

  return new StateGraph({ state: VerifySubgraphStateSchema })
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
  state: VerifySubgraphState,
  retryBudget: number,
): "end" | "repair" | "give_up" {
  if (state.envelope !== null) return "end";
  return state.repair_attempts < retryBudget ? "repair" : "give_up";
}
