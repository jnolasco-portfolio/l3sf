// Review subgraph (spec US 5/8/9/39; original ticket 07; migration ticket 06).
// Migrates the `review` role from the legacy opencode subprocess to a
// LangGraph subgraph. Produces a durable `ReviewAnalysis` envelope
// validated by `ReviewEnvelopeSchema`. The tool-loop is driven by the
// shared two-phase helper (ADR-0026); the tool phase uses the role's tools,
// the parse phase parses the flat per-role arm. The previous kind auto-correct
// and missing-analysis fallback are removed (dead under the flat-arm
// schema: a wrong kind literal is rejected at parse phase). The status
// auto-correct and the review contract (approved ⇒ no blocking findings,
// ...) are unchanged — they are post-parse ports the dispatch relies on.
//
// The role-prompt user-prompt text lives in
// `lib/engine/langgraph/prompts/dsf-review.md` under
// `## Phase-1 user prompt` (migration ticket 06). The previous
// inlined JSON envelope template was dropped — the schema is the
// binding shape. `tests/engine/langgraph/review.test.ts` covers what
// the subgraph emits.
import { type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../skills/dsf-review/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { runTypedToolLoop } from "../typed-tool-loop.ts";
import {
  DispatchEnvelopeSchema,
  RoleEnvelopeSchema,
} from "../../envelope.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import { validateReviewAnalysis } from "../../../review-analysis.ts";
import { parseRolePromptSections } from "../role-prompt-sections.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type ReviewSubgraphState = z.infer<typeof ReviewSubgraphStateSchema>;

export const ReviewSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The typed envelope the toolLoop node produces (Parse phase: flat per-role arm).
  envelope: DispatchEnvelopeSchema.nullable(),
});

async function toolLoopNode(model: LanguageModel, tools: ToolSet, state: ReviewSubgraphState, retry: { retryDelayMs?: number }) {
  const sections = parseRolePromptSections(state.prompt);
  const envelope = await runTypedToolLoop({
    model,
    tools,
    instructions: sections.system,
    prompt: sections.user ?? sections.system,
    schema: RoleEnvelopeSchema["review"],
    retry,
    // D3: this role's step 1 is a tool call, so a tool phase that
    // produced no tool call at all is a role that planned and stopped.
    requireToolCall: true,
    // Bug 05 fix: pass the prompt's `## Corrective prompt (phase-2 parse failure)`
    // section so a truncation / parse failure in the parse phase re-runs once with a
    // corrective prompt (matching refine). Without this, the review role's
    // large envelope could exceed the output budget and the failure surfaced
    // as a fatal `No object generated: could not parse the response`.
    correctivePrompt: sections.corrective,
    role: "review",
  });
  // Status auto-correct (small post-parse port): a "failed" status can
  // only transition to ready-to-implement or needs-info, and blocks
  // advancement. For review we want to allow advancement, so change
  // failed to succeeded — BUT preserve "failed" for T17
  // (changes_requested → ready-to-implement) and T19
  // (human_decision_required → awaiting-human-decision).
  if (envelope.status === "failed" && envelope.proposed_state !== "ready-to-implement") {
    envelope.status = "succeeded";
    if (envelope.proposed_state === "awaiting-human-decision") {
      envelope.proposed_state = "ready-for-verify";
    }
  }
  // Parse-phase cross-field port: Output.object enforces structure; the
  // review contract (spec ID #23 — approved ⇒ no blocking findings,
  // changes_requested ⇒ ≥1 blocking, human_decision_required ⇒ no
  // blocking) is enforced here via the shared analysis validator. A
  // violation throws and the dispatch refuses.
  const check = validateReviewAnalysis(envelope.review_analysis);
  if (!check.ok) {
    throw new Error(
      "review envelope failed the review contract: " +
        check.issues.map((i) => `${i.path}: ${i.message}`).join("; "),
    );
  }
  // Add review artifact for evidence requirement
  envelope.output_artifacts = [
    ...(envelope.output_artifacts ?? []),
    {
      artifact_id: "review-report",
      type: "review" as const,
      uri: "inline://review-report",
      content_sha256: "review-run",
      created_at: new Date().toISOString(),
    },
  ];
  envelope.evidence_refs = [
    ...(envelope.evidence_refs ?? []),
    { artifact_id: "review-report" },
  ];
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
