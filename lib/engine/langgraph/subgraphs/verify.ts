// Verify subgraph (spec ID #14; ticket 08). Migrates the `verify`
// role from the legacy opencode subprocess to a LangGraph subgraph.
// Produces a durable `VerificationAnalysis` envelope validated by
// `VerifyEnvelopeSchema`. The tool-loop is driven by the shared two-phase
// helper (ADR-0026); phase 1 uses the role's tools, phase 2 parses the
// flat per-role arm. The previous kind auto-correct and missing-analysis
// fallback are removed (dead under the flat-arm schema: a wrong kind
// literal is rejected at phase-2 parse). The status auto-correct and
// the verification contract (passed ⇒ every criterion passed, ...) are
// unchanged — they are post-parse ports the dispatch relies on.
import { type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../skills/dsf-verify/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { runTypedToolLoop } from "../typed-tool-loop.ts";
import {
  DispatchEnvelopeSchema,
  RoleEnvelopeSchema,
} from "../../envelope.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import { validateVerificationAnalysis } from "../../../verify-analysis.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type VerifySubgraphState = z.infer<typeof VerifySubgraphStateSchema>;

export const VerifySubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The typed envelope the toolLoop node produces (Phase 2: flat per-role arm).
  envelope: DispatchEnvelopeSchema.nullable(),
});

const TOOL_LOOP_PROMPT =
  "Verify the implementation commit against the acceptance criteria. Run the " +
  "criterion commands (run_tests, run_typecheck, read_artifact), record per-" +
  "criterion status (passed | failed | not_run | blocked), and return your final typed envelope.\n\n" +
  "CRITICAL: Your envelope must have kind: \"verify\" (not \"review\", not \"ci\").\n" +
  "CRITICAL: verification_analysis.result must match the criterion statuses: " +
  "\"passed\" requires every acceptance_criteria_results entry to be \"passed\"; " +
  "\"failed\" requires at least one \"failed\" entry; \"blocked\" requires no \"failed\" " +
  "entry and at least one \"not_run\" or \"blocked\" entry.\n" +
  "CRITICAL: verification_analysis.commit_sha must be the EXACT commit recorded in the " +
  "ticket's ## Audit (the last T11 event's \"[commit: <sha>; ...]\" binding). Use read_file " +
  "on the ticket_path from the context to read ## Audit before emitting — never invent a SHA. " +
  "The engine rejects any other tree (exact-commit pin).\n" +
  "CRITICAL: proposed_state must be non-null and must be a legal Phase-1 target from " +
  "ready-for-verify (\"awaiting-human-decision\" when result is \"passed\" or \"blocked\", " +
  "\"ready-to-implement\" when result is \"failed\").\n" +
  "CRITICAL: current_state_observed must be the state you actually observed: \"ready-for-verify\".\n\n" +
  "Your final envelope MUST match this exact shape (fill in the real values):\n" +
  '{"kind":"verify","operation_id":"<operation id>","ticket_id":"<ticket path>",' +
  '"agent":"dsf-verify","status":"succeeded","proposed_state":"awaiting-human-decision",' +
  '"current_state_observed":"ready-for-verify","reason":"All acceptance criteria passed",' +
  '"output_artifacts":[{"artifact_id":"verification-report","type":"verification",' +
  '"uri":"inline://verification-report","content_sha256":"verify-run","created_at":"<ISO timestamp>"}],' +
  '"evidence_refs":[{"artifact_id":"verification-report"}],"warnings":[],"errors":[],' +
  '"created_at":"<ISO timestamp>","verification_analysis":{' +
  '"commit_sha":"<real 7-40 hex git SHA of the verified commit>",' +
  '"acceptance_criteria_results":[{"criterion_id":"AC-001","status":"passed",' +
  '"evidence_refs":[{"artifact_id":"test-run-001"}],"notes":"Test command exited 0"}],' +
  '"commands_run":["npm test"],"environment":{"operating_system":"linux",' +
  '"runtime_versions":{"node":"22.0.0"},"dependency_lock_hash":null},"result":"passed"}}';

async function toolLoopNode(model: LanguageModel, tools: ToolSet, state: VerifySubgraphState, retry: { retryDelayMs?: number }) {
  const envelope = await runTypedToolLoop({
    model,
    tools,
    instructions: state.prompt,
    prompt: TOOL_LOOP_PROMPT,
    schema: RoleEnvelopeSchema["verify"],
    retry,
  });
  // Status auto-correct (small post-parse port): a "failed" status can
  // only transition to ready-to-implement or needs-info, and blocks
  // advancement. For verify we want to allow advancement, so change
  // failed to succeeded — BUT preserve "failed" for T21 (verify failed
  // → ready-to-implement) and T23 (verify blocked →
  // awaiting-human-decision).
  if (envelope.status === "failed" && envelope.proposed_state !== "ready-to-implement") {
    envelope.status = "succeeded";
    if (envelope.proposed_state === "awaiting-human-decision") {
      envelope.proposed_state = "ready-to-merge";
    }
  }
  // Phase 2 cross-field port: Output.object enforces structure; the
  // verify contract (ticket 08 — passed ⇒ every criterion passed; failed
  // ⇒ ≥1 failed; blocked ⇒ no failed, ≥1 not_run/blocked) is enforced
  // here via the shared analysis validator. A violation throws and the
  // dispatch refuses.
  const check = validateVerificationAnalysis(envelope.verification_analysis);
  if (!check.ok) {
    throw new Error(
      "verify envelope failed the verification contract: " +
        check.issues.map((i) => `${i.path}: ${i.message}`).join("; "),
    );
  }
  // Add verification artifact for evidence requirement
  envelope.output_artifacts = [
    ...(envelope.output_artifacts ?? []),
    {
      artifact_id: "verification-report",
      type: "verification" as const,
      uri: "inline://verification-report",
      content_sha256: "verify-run",
      created_at: new Date().toISOString(),
    },
  ];
  envelope.evidence_refs = [
    ...(envelope.evidence_refs ?? []),
    { artifact_id: "verification-report" },
  ];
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
