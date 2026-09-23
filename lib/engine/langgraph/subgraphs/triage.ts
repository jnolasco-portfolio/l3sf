// Triage subgraph (spec US 5/8/9/39; ticket 04). Implements the per-role
// skeleton `plan → tool-loop → repair? → emit`:

import { generateText, ToolLoopAgent, type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../.opencode/skills/triage/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { extractEnvelope } from "../../envelope.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import { isTransientFailure, withTransientRetry } from "../transient-retry.ts";
import { DispatchEnvelopeSchema } from "../../envelope.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { ExtractError } from "../../envelope_impl/extractor.ts";
import type { TransientRetryOptions } from "../transient-retry.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type { Envelope } from "../../envelope.ts";
export type TriageSubgraphState = z.infer<typeof TriageSubgraphStateSchema>;

export const TriageSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The latest emission text (from `plan`'s draft or the tool loop's final
  // answer). `emit` validates this.
  raw: z.string().nullable(),
  // The extraction/validation error from the last emit, formatted for the
  // model, or null while the last emit succeeded.
  repair_feedback: z.string().nullable(),
  // How many times the repair loop has re-run the tool loop after a failed
  // emit (bounded by `retryBudget`).
  repair_attempts: z.number().int().min(0).default(0),
  // The canonical envelope the emit node extracted (or give_up's
  // `human_decision_required` refusal).
  envelope: DispatchEnvelopeSchema.nullable(),
});

/**
 * The tool-loop user prompt. The model generates the final `<agent_result>`
 * envelope text.
 */
const TOOL_LOOP_USER_PROMPT =
  "Verify the triage analysis against the ticket using your tools, then " +
  "emit your <agent_result> envelope.";

/**
 * Helper to construct the prompt for each turn, including repair feedback.
 */
function feedbackSuffix(state: TriageSubgraphState): string {
  if (state.repair_feedback !== null) {
    return (
      "\n\nA previous emission failed extraction/validation:\n" +
      state.repair_feedback +
      "\nFix the reported issues and emit a corrected <agent_result> envelope."
    );
  }
  if (state.raw !== null) {
    return "\n\nFirst-pass draft from the plan step:\n" + state.raw;
  }
  return "";
}

async function planNode(model: LanguageModel, state: TriageSubgraphState, retry: TransientRetryOptions) {
  const result = await withTransientRetry(
    () => generateText({
      model,
      system: state.prompt,
      prompt: "Draft the triage analysis and prepare your <agent_result> envelope.",
    }),
    retry,
  );
  return { raw: result.text, repair_feedback: null, repair_attempts: 0 };
}

async function toolLoopNode(model: LanguageModel, tools: ToolSet, state: TriageSubgraphState, retry: TransientRetryOptions) {
  const agent = new ToolLoopAgent({
    model,
    tools,
    instructions: state.prompt + feedbackSuffix(state),
  });
  const result = await withTransientRetry(
    () => agent.generate({ prompt: TOOL_LOOP_USER_PROMPT }),
    retry,
  );
  return { raw: result.text };
}

function emitNode(state: TriageSubgraphState) {
  const extracted = extractEnvelope(state.raw ?? "");
  if ("envelope" in extracted && extracted.envelope) {
    return { envelope: extracted.envelope, repair_feedback: null };
  }
  if ("error" in extracted) {
    return {
      envelope: null,
      repair_feedback: formatExtractFailure(extracted.error),
    };
  }
  return { envelope: null, repair_feedback: "unknown extraction failure" };
}

function repairNode(state: TriageSubgraphState) {
  return { repair_attempts: state.repair_attempts + 1 };
}

function giveUpNode(state: TriageSubgraphState) {
  return {
    envelope: {
      operation_id: state.operation_id,
      ticket_id: extractTicketIdFromPrompt(state.prompt),
      agent: "dsf-triage",
      status: "human_decision_required" as const,
      proposed_state: null,
      current_state_observed: extractCurrentStateFromPrompt(state.prompt),
      reason: "triage analysis failed extraction/validation after the repair budget",
      output_artifacts: [],
      evidence_refs: [],
      warnings: [state.repair_feedback ?? "emission failed validation"],
      errors: [],
      created_at: new Date().toISOString(),
      kind: "triage" as const,
      triage_analysis: {
        classification: {
          work_type: "chore" as const,
          urgency: "low" as const,
          impact: "low" as const,
          dependencies: [],
          risks: ["triage analysis could not be produced; see warnings"],
        },
        duplicate_analysis: {
          is_duplicate: false,
          candidate_ticket_ids: [],
          similarity_reason: "no triage analysis was produced",
          recommended_action: "continue_investigation" as const,
        },
      },
    },
  };
}

function extractTicketIdFromPrompt(prompt: string): string {
  const match = prompt.match(/ticket_path:\s*(\S+)/);
  return match ? (match[1] ?? "unknown") : "unknown";
}

function extractCurrentStateFromPrompt(prompt: string): string {
  const match = prompt.match(/current_state:\s*(\S+)/);
  return match ? (match[1] ?? "needs-triage") : "needs-triage";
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

export interface TriageSubgraphOptions {
  model?: LanguageModel;
  tools?: ToolSet;
  /** Per-call seam instances (Workspace/ArtifactStore/SkillRegistry) the
   *  role's tools close over. Absent → contract-only `roleTools` bindings. */
  toolDeps?: ToolDeps;
  /** Policy gate guarding the wired tool executes (workspace ops still
   *  assert their own gate; this layers the tool-level guard). */
  policyGate?: PolicyGate;
  retryBudget?: number;
  retryDelayMs?: number;
  checkpointer?: BaseCheckpointSaver;
}

export function buildTriageSubgraph(options: TriageSubgraphOptions = {}) {
  const model = options.model ?? getModel("triage");
  const tools =
    options.tools ??
    (options.toolDeps !== undefined
      ? bindRoleTools("triage", options.toolDeps, options.policyGate)
      : roleTools);
  const retryBudget = options.retryBudget ?? 2;
  const checkpointer = options.checkpointer;
  const retryOptions = { retryDelayMs: options.retryDelayMs ?? 5_000 };

  return new StateGraph({ state: TriageSubgraphStateSchema })
    .addNode("plan", (state) => planNode(model, state, retryOptions))
    .addNode("toolLoop", (state) => toolLoopNode(model, tools, state, retryOptions))
    .addNode("emit", (state) => emitNode(state))
    .addNode("repair", (state) => repairNode(state))
    .addNode("give_up", (state) => giveUpNode(state))
    .addEdge(START, "plan")
    .addEdge("plan", "toolLoop")
    .addEdge("toolLoop", "emit")
    .addConditionalEdges("emit", (state) => routeAfterEmit(state, retryBudget), {
      end: END,
      repair: "repair",
      give_up: "give_up",
    })
    .addEdge("repair", "toolLoop")
    .addEdge("give_up", END)
    .compile(checkpointer ? { checkpointer } : undefined);
}

function routeAfterEmit(state: TriageSubgraphState, retryBudget: number): "end" | "repair" | "give_up" {
  if (state.envelope !== null) return "end";
  return state.repair_attempts < retryBudget ? "repair" : "give_up";
}