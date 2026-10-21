// Implement subgraph (spec US 5/8/9/39; ticket 06). Migrates the `implement`
// role from the legacy opencode subprocess to a LangGraph subgraph.
// Produces a durable `ImplementAnalysis` envelope (with `commit_sha`)
// validated by `ImplementEnvelopeSchema`. The tool-loop is driven by the
// shared two-phase helper (ADR-0026); the tool phase uses the role's tools,
// the parse phase parses the flat per-role arm. The previous kind and commit_sha
// auto-fixes are removed (dead under the flat-arm schema: a wrong kind
// literal or invalid git SHA is rejected at parse phase). The
// `evidence_refs` fallback is kept: it is a live post-parse enrichment
// that downstream audit consumers depend on.
//
// The per-call directive (TDD sequence, scope-change status, commit_sha /
// evidence_refs rules) lives in `lib/engine/langgraph/prompts/dsf-implement.md`
// as the "Per-call directive" section. `dispatch.ts` reads that file and
// passes its content here as `state.prompt`, which is used for both the
// system instructions and the tool-phase user prompt — single markdown
// source of truth.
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
import { parseRolePromptSections } from "../role-prompt-sections.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type ImplementSubgraphState = z.infer<typeof ImplementSubgraphStateSchema>;

export const ImplementSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The typed envelope the toolLoop node produces (Parse phase: flat per-role arm).
  envelope: DispatchEnvelopeSchema.nullable(),
});

async function toolLoopNode(model: LanguageModel, tools: ToolSet, state: ImplementSubgraphState, retry: { retryDelayMs?: number }) {
  // QA r3 F2: a parse-phase failure (e.g. maxOutputTokens truncation)
  // re-runs once with the role prompt's corrective section, matching
  // refine and review. The T11 first-attempt flakiness the r3 sweep saw
  // — "No object generated" then retry succeeded — came from this
  // subgraph lacking a corrective prompt.
  const sections = parseRolePromptSections(state.prompt);
  const envelope = await runTypedToolLoop({
    model,
    tools,
    instructions: sections.system,
    prompt: sections.user ?? sections.system,
    schema: RoleEnvelopeSchema["implement"],
    retry,
    // D3: this role's step 1 is a tool call, so a tool phase that
    // produced no tool call at all is a role that planned and stopped.
    requireToolCall: true,
    correctivePrompt: sections.corrective,
    role: "implement",
  });
  // Live post-parse enrichment: if the model did not point any evidence_ref
  // at the implement commit artifact, inject the reference so downstream
  // audit consumers can join artifact_id back to the SHA. (The kind literal
  // and git-SHA cross-field invariants are enforced by the flat-arm
  // schema, so the previous auto-fix blocks for those are removed —
  // rejections surface at parse phase as NoObjectGeneratedError.)
  if (!envelope.evidence_refs || envelope.evidence_refs.length === 0) {
    const impl = envelope.implement_analysis;
    // Only join a real commit artifact back to the SHA. A commit-less
    // envelope (T12 scope-change stop has a null commit_sha by schema
    // invariant) must never gain a fabricated sha — the enrichment's stated
    // purpose is joining the implement commit; inventing "commit-abc1234"
    // here planted a fake reference into the ticket `## Audit` that later
    // dispatches adopted. (Ticket `implement-scope-change-evidence-
    // pollution/01`, sweep qa-e2e-quick-2026-10-19-rerun, bug 07.)
    if (impl?.commit_sha && /^[a-f0-9]{7,40}$/i.test(impl.commit_sha)) {
      envelope.evidence_refs = [{ artifact_id: `commit-${impl.commit_sha}` }];
    }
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
