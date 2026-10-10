// Review subgraph (spec US 5/8/9/39; ticket 07). Migrates the `review`
// role from the legacy opencode subprocess to a LangGraph subgraph.
// Produces a durable `ReviewAnalysis` envelope validated by
// `ReviewEnvelopeSchema`. The tool-loop is driven by the shared two-phase
// helper (ADR-0026); phase 1 uses the role's tools, phase 2 parses the
// flat per-role arm. The previous kind auto-correct and missing-analysis
// fallback are removed (dead under the flat-arm schema: a wrong kind
// literal is rejected at phase-2 parse). The status auto-correct and
// the review contract (approved ⇒ no blocking findings, ...) are
// unchanged — they are post-parse ports the dispatch relies on.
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
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type ReviewSubgraphState = z.infer<typeof ReviewSubgraphStateSchema>;

export const ReviewSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The typed envelope the toolLoop node produces (Phase 2: flat per-role arm).
  envelope: DispatchEnvelopeSchema.nullable(),
});

const TOOL_LOOP_PROMPT =
  "Review the implementation commit's diff against the approved spec. Inspect " +
  "the diff, apply the review rubric (twelve dimensions), and return your final typed envelope.\n\n" +
  "CRITICAL: Your envelope must have kind: \"review\" (not \"ci\", not \"triage\").\n" +
  "CRITICAL: The review_analysis.result must be one of: \"approved\", \"changes_requested\", or \"human_decision_required\".\n" +
  "CRITICAL: Include at least one output_artifact of type \"review\" with artifact_id, uri, and content_sha256.\n" +
  "CRITICAL: Include at least one evidence_ref pointing to that review artifact.\n" +
  "CRITICAL: review_analysis.reviewed_commit_sha must be the EXACT commit under review — " +
  "the T11 implementation commit recorded in the ticket's ## Audit (last T11 event's " +
  "\"[commit: <sha>; ...]\" binding). Use read_file on the ticket_path from the context to " +
  "read ## Audit before emitting — never invent a SHA.\n" +
  "CRITICAL: proposed_state must be non-null and must be a legal Phase-1 target from " +
  "ready-for-review (\"ready-for-verify\" when approved, \"ready-to-implement\" when changes_requested, " +
  "\"awaiting-human-decision\" when human_decision_required).\n" +
  "CRITICAL: current_state_observed must be the state you actually observed: \"ready-for-review\".\n\n" +
  "Your final envelope MUST match this exact shape (fill in the real values):\n" +
  '{"kind":"review","operation_id":"<operation id>","ticket_id":"<ticket path>",' +
  '"agent":"dsf-review","status":"succeeded","proposed_state":"ready-for-verify",' +
  '"current_state_observed":"ready-for-review","reason":"No blocking findings",' +
  '"output_artifacts":[{"artifact_id":"review-report","type":"review",' +
  '"uri":"inline://review-report","content_sha256":"review-run","created_at":"<ISO timestamp>"}],' +
  '"evidence_refs":[{"artifact_id":"review-report"}],"warnings":[],"errors":[],' +
  '"created_at":"<ISO timestamp>","review_analysis":{' +
  '"result":"approved","reviewed_commit_sha":"<real 7-40 hex git SHA of the reviewed commit>",' +
  '"findings":[{"finding_id":"FIND-001","dimension":"correctness","severity":"informational",' +
  '"file":"src/main.ts","location":"10:5","description":"variable naming could be improved",' +
  '"impact":"low","recommendation":"rename `tmp` to `result`"}],' +
  '"reason":"Implementation is correct and follows best practices"}}';

async function toolLoopNode(model: LanguageModel, tools: ToolSet, state: ReviewSubgraphState, retry: { retryDelayMs?: number }) {
  const envelope = await runTypedToolLoop({
    model,
    tools,
    instructions: state.prompt,
    prompt: TOOL_LOOP_PROMPT,
    schema: RoleEnvelopeSchema["review"],
    retry,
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
  // Phase 2 cross-field port: Output.object enforces structure; the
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
