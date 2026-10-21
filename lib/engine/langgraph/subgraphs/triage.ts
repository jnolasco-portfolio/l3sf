// Triage subgraph (spec US 5/8/9/39; ticket 04; migration ticket 03). Implements
// the per-role skeleton `tool-loop → emit` driven by the shared two-phase
// typed tool loop (ADR-0026). The tool phase runs the role's tool loop with no
// `output`; the parse phase parses the final envelope against the flat per-role
// `TriageEnvelopeSchema` (no union on the wire — llama.cpp can serve both
// phases).
//
// The role-prompt user-prompt text lives in
// `lib/engine/langgraph/prompts/dsf-triage.md` under
// `## Phase-1 user prompt` (ticket 03). We parse `state.prompt` once with
// `parseRolePromptSections` (ticket 02) and pass the `system` and `user`
// slots through to `runTypedToolLoop`. When the .md lacks the user section
// (legacy fixtures, cassettes), the subgraph falls back to passing
// `state.prompt` as the user prompt — implement.ts parity, so existing
// tests stay green.
import { type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../skills/dsf-triage/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { runTypedToolLoop } from "../typed-tool-loop.ts";
import {
  DispatchEnvelopeSchema,
  RoleEnvelopeSchema,
} from "../../envelope.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import { parseRolePromptSections } from "../role-prompt-sections.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type TriageSubgraphState = z.infer<typeof TriageSubgraphStateSchema>;

export const TriageSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The typed envelope the toolLoop node produces (Parse phase: flat per-role
  // arm). Null until toolLoop completes; if toolLoop emitted invalid output,
  // the node throws and the subgraph does not proceed to emit. The state
  // type is the union (downstream consumers read it as such); the flat arm
  // is assignable to the union.
  envelope: DispatchEnvelopeSchema.nullable(),
});

async function toolLoopNode(model: LanguageModel, tools: ToolSet, state: TriageSubgraphState, retry: { retryDelayMs?: number }) {
  // Parse the role's .md file (concatenated with promptArgs by dispatch)
  // into system + user sections. The `user` slot, when present, is the
  // tool-phase user prompt; otherwise fall back to system (parity with the
  // pre-migration setup and with implement.ts's two-same-prompt call).
  const sections = parseRolePromptSections(state.prompt);
  const envelope = await runTypedToolLoop({
    model,
    tools,
    instructions: sections.system,
    prompt: sections.user ?? sections.system,
    schema: RoleEnvelopeSchema["triage"],
    role: "triage",
    retry,
    // D3: this role's step 1 is a tool call, so a tool phase that
    // produced no tool call at all is a role that planned and stopped.
    requireToolCall: true,
  });
  return { envelope };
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
  const checkpointer = options.checkpointer;
  const retryOptions = { retryDelayMs: options.retryDelayMs ?? 5_000 };

  return new StateGraph({ state: TriageSubgraphStateSchema })
    .addNode("toolLoop", (state) => toolLoopNode(model, tools, state, retryOptions))
    .addNode("emit", (state) => ({ envelope: state.envelope }))
    .addEdge(START, "toolLoop")
    .addEdge("toolLoop", "emit")
    .addEdge("emit", END)
    .compile(checkpointer ? { checkpointer } : undefined);
}
