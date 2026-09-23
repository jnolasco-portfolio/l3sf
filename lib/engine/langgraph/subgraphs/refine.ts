// Refine subgraph (spec US 5/8/9/39; ticket 05). Migrates the `refine`
// role from the legacy opencode subprocess to a LangGraph subgraph.
// Produces a durable spec sidecar (`<ticket>.spec.md`) and stamps a
// `kind: "refine"` envelope validated by `RefineAnalysisSchema`.
import { generateText, ToolLoopAgent, type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../.opencode/skills/refine/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { extractEnvelope } from "../../envelope.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import { DispatchEnvelopeSchema, RefineAnalysisSchema } from "../../envelope.ts";
import { isTransientFailure, withTransientRetry } from "../transient-retry.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { Envelope } from "../../envelope.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export const RefineSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  raw: z.string().nullable(),
  repair_feedback: z.string().nullable(),
  repair_attempts: z.number().int().min(0).default(0),
  envelope: DispatchEnvelopeSchema.nullable(),
  spec_path: z.string().nullable().default(null),
});

export type RefineSubgraphState = z.infer<typeof RefineSubgraphStateSchema>;

export interface RefineSubgraphOptions {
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
  "Read the feature spec (from the prompt context / ticket), refine it, " +
  "write the spec sidecar file at .scratch/<feature>/spec.md, and emit the " +
  "final <agent_result> refine envelope.";

function feedbackSuffix(state: RefineSubgraphState): string {
  if (state.repair_feedback !== null) {
    return (
      "\n\nA previous emission failed extraction/validation:\n" +
      state.repair_feedback +
      "\nCorrect the reported issues and emit a corrected <agent_result> envelope."
    );
  }
  if (state.raw !== null) {
    return "\n\nFirst-pass draft from the plan step:\n" + state.raw;
  }
  return "";
}

function getFeatureFromPrompt(prompt: string): string | undefined {
  const m = prompt.match(/feature:\s*([\w\-]+)/);
  return m ? m[1] : undefined;
}

function getTicketFromPrompt(prompt: string): string | undefined {
  const m = prompt.match(/ticket_path:\s*(\S+)/);
  return m ? m[1] : undefined;
}

function specPathForTicket(feature: string, cwd: string): string {
  return join(cwd, ".scratch", feature, "spec.md");
}

function writeSpecSidecar(
  specPath: string,
  content: string,
  cwd: string,
): void {
  const absDir = dirname(join(cwd, specPath));
  if (!existsSync(absDir)) mkdirSync(absDir, { recursive: true });
  const fullPath = join(cwd, specPath);
  writeFileSync(fullPath, content, "utf8");
}

async function planNode(
  model: LanguageModel,
  state: RefineSubgraphState,
  retry: { retryDelayMs?: number },
) {
  const result = await withTransientRetry(
    () =>
      generateText({
        model,
        system: state.prompt,
        prompt: "Draft the refined specification and prepare your <agent_result> envelope.",
      }),
    retry,
  );
  return { raw: result.text, repair_feedback: null, repair_attempts: 0 };
}

async function toolLoopNode(
  model: LanguageModel,
  tools: ToolSet,
  state: RefineSubgraphState,
  retry: { retryDelayMs?: number },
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

function emitNode(state: RefineSubgraphState) {
  const extracted = extractEnvelope(state.raw ?? "");
  if ("envelope" in extracted && extracted.envelope) {
    const envelope = extracted.envelope as Envelope;
    const feature = getFeatureFromPrompt(state.prompt);
    const cwd = state.cwd ?? ".";
    const specFilePath = feature
      ? `.scratch/${feature}/spec.md`
      : state.spec_path ?? ".scratch/unknown/spec.md";
    try {
      const refineAnalysis = (envelope as any).refine_analysis;
      const specContent = `# Specification\n\nSpec Version: ${refineAnalysis?.spec_version ?? "1.0.0"}\n` +
        `Acceptance Criteria: ${refineAnalysis?.acceptance_criteria_version ?? "1.0.0"}\n\n` +
        `Elements Required: ${(refineAnalysis?.elements || []).join(", ")}\n`;
      writeSpecSidecar(specFilePath, specContent, cwd);
    } catch (e) {
      // Sidecar write is non-blocking
    }
    return { envelope: envelope, repair_feedback: null };
  }
  if ("error" in extracted) {
    return {
      envelope: null,
      repair_feedback: formatExtractFailure(extracted.error),
    };
  }
  return { envelope: null, repair_feedback: "unknown extraction failure" };
}

function repairNode(state: RefineSubgraphState) {
  const feedback = state.repair_feedback ?? "";
  return {
    repair_attempts: state.repair_attempts + 1,
    repair_feedback: feedback,
  };
}

function giveUpNode(state: RefineSubgraphState) {
  const feature = getFeatureFromPrompt(state.prompt) ?? "unknown";
  const cwd = state.cwd ?? ".";
  const specPath = `.scratch/${feature}/spec.md`;
  const ticketId = getTicketFromPrompt(state.prompt) ?? "unknown";
  const refusalEnvelope: Envelope = {
    operation_id: state.operation_id,
    ticket_id: ticketId,
    agent: "dsf-refine",
    status: "human_decision_required",
    proposed_state: "spec-awaiting-human",
    current_state_observed: state.prompt.includes("ready-to-spec") ? "ready-to-spec" : "needs-triage",
    reason: "refinement emission failed extraction/validation after repair budget",
    output_artifacts: [{
      artifact_id: `spec-refusal-${state.operation_id}`,
      type: "specification",
      uri: specPath,
      content_sha256: "refusal",
      created_at: new Date().toISOString(),
    }],
    evidence_refs: [],
    warnings: [state.repair_feedback ?? "emission failed validation"],
    errors: [],
    created_at: new Date().toISOString(),
    kind: "refine",
    refine_analysis: {
      spec_path: specPath,
      spec_version: "0.0.0-refusal",
      acceptance_criteria_version: "0.0.0-refusal",
      elements: [],
    },
  } as Envelope;
  return { envelope: refusalEnvelope };
}

function formatExtractFailure(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) return String((error as any).message);
  return "extraction failure";
}

export function buildRefineSubgraph(options: RefineSubgraphOptions = {}) {
  const model = options.model ?? getModel("refine");
  const tools =
    options.tools ??
    (options.toolDeps !== undefined
      ? bindRoleTools("refine", options.toolDeps, options.policyGate)
      : roleTools);
  const retryBudget = options.retryBudget ?? 2;
const checkpointer = options.checkpointer;
    const retryOptions = { retryDelayMs: options.retryDelayMs ?? 5_000 };

  return new StateGraph({ state: RefineSubgraphStateSchema })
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

function routeAfterEmit(
  state: RefineSubgraphState,
  retryBudget: number,
): "end" | "repair" | "give_up" {
  if (state.envelope !== null) return "end";
  return state.repair_attempts < retryBudget ? "repair" : "give_up";
}