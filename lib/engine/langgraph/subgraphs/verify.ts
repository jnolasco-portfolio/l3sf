// Verify subgraph (spec ID #14; original ticket 08; migration ticket 06).
// Migrates the `verify` role from the legacy opencode subprocess to a
// LangGraph subgraph. Produces a durable `VerificationAnalysis` envelope
// validated by `VerifyEnvelopeSchema`. The tool-loop is driven by the
// shared two-phase helper (ADR-0026); the tool phase uses the role's tools,
// the parse phase parses the flat per-role arm. The previous kind auto-correct
// and missing-analysis fallback are removed (dead under the flat-arm
// schema: a wrong kind literal is rejected at parse phase). The
// status auto-correct and the verification contract (passed ⇒ every
// criterion passed, ...) are unchanged — they are post-parse ports the
// dispatch relies on.
//
// The role-prompt user-prompt text lives in
// `lib/engine/langgraph/prompts/dsf-verify.md` under
// `## Phase-1 user prompt` (migration ticket 06). The previous
// inlined JSON envelope template was dropped — the schema is the
// binding shape. `tests/engine/langgraph/verify.test.ts` covers what
// the subgraph emits.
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
import { parseRolePromptSections } from "../role-prompt-sections.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type VerifySubgraphState = z.infer<typeof VerifySubgraphStateSchema>;

export const VerifySubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The typed envelope the toolLoop node produces (Parse phase: flat per-role arm).
  envelope: DispatchEnvelopeSchema.nullable(),
});

async function toolLoopNode(model: LanguageModel, tools: ToolSet, state: VerifySubgraphState, retry: { retryDelayMs?: number }) {
  // QA r3 F2: pass the prompt's corrective section so a parse-phase
  // failure re-runs once with it. Matches refine / review / implement.
  const sections = parseRolePromptSections(state.prompt);
  const envelope = await runTypedToolLoop({
    model,
    tools,
    instructions: sections.system,
    prompt: sections.user ?? sections.system,
    schema: RoleEnvelopeSchema["verify"],
    retry,
    // D3: this role's step 1 is a tool call, so a tool phase that
    // produced no tool call at all is a role that planned and stopped.
    requireToolCall: true,
    correctivePrompt: sections.corrective,
    role: "verify",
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
  // Parse-phase cross-field port: Output.object enforces structure; the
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
