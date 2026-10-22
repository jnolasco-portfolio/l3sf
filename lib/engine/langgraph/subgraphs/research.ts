// Research subgraph (ADR-0017; migration ticket 04). Direct two-phase typed
// tool loop (ADR-0026) against the read-only research toolset. The tool phase
// runs the agent with `context7_query` and `web_search`; the parse phase parses
// the final `ResearchArtifact` envelope against the flat
// `ResearchArtifactSchema`. research is invoked from dsf-refine via
// `skill_run('dsf-research', ...)`; it is on the
// `dsf run --feature=hello-world --prompt=...` critical path, so it is
// in scope for the llama.cpp compatibility fix.
//
// The role-prompt user-prompt text lives in
// `lib/engine/langgraph/prompts/dsf-research.md` under
// `## Phase-1 user prompt` (ticket 04). We parse `state.prompt` once with
// `parseRolePromptSections` (ticket 02) and pass the `system` and `user`
// slots through to `runTypedToolLoop`. When the .md lacks the user
// section (legacy fixtures, cassettes), the subgraph falls back to
// passing `state.prompt` as the user prompt.
import { type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../skills/dsf-research/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { runTypedToolLoop } from "../typed-tool-loop.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import { parseRolePromptSections } from "../role-prompt-sections.ts";
import {
  ResearchArtifactSchema,
} from "../../../../skills/dsf-research/schemas.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export const ResearchSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The flat research artifact the parse phase parses from the model. Null until
  // the tool loop completes; if the parse phase fails, the node throws
  // and the dispatch refuses.
  research_artifact: ResearchArtifactSchema.nullable(),
});

export type ResearchSubgraphState = z.infer<typeof ResearchSubgraphStateSchema>;

async function toolLoopNode(
  model: LanguageModel,
  tools: ToolSet,
  state: ResearchSubgraphState,
  retry: { retryDelayMs?: number },
) {
  // Research is read-only — strip write-capable tools defensively even
  // though RoleTooling already omits them.
  const readOnlyTools: ToolSet = Object.fromEntries(
    Object.entries(tools).filter(([name]) => !name.endsWith("_patch")),
  );
  const sections = parseRolePromptSections(state.prompt);
  const research_artifact = await runTypedToolLoop({
    model,
    tools: readOnlyTools,
    instructions: sections.system,
    prompt: sections.user ?? sections.system,
    schema: ResearchArtifactSchema,
    role: "research",
    retry,
    // One corrective re-parse, same as implement/refine/review/verify. The
    // error detector's roles are schema-strict and the model is stochastic:
    // three of four standalone research runs on 2026-10-22 died on a single
    // malformed field (`adr_id: "none"`, a non-URL `source_url`) and each
    // death ended the whole refine dispatch, because refine's
    // `skill_run('dsf-research', …)` has no retry of its own.
    correctivePrompt: sections.corrective,
    // D3: this role's step 1 is a tool call, so a tool phase that
    // produced no tool call at all is a role that planned and stopped.
    requireToolCall: true,
  });
  return { research_artifact };
}

// Research is invoked from dsf-refine via skill_run. The research subgraph
// does not write spec.md; it produces a typed ResearchArtifact envelope
// that refine embeds into spec.md sections.
//
// The subgraph is currently a tool-loop node only (no emit node): refine
// reads `research_artifact` from the state and embeds it. Future versions
// may add an emit node for replay-cassette parity with other roles.
//
// The toolset is the research role's own (ADR-0017): read, search, the
// context7 and web search lookups, and the todo list. It previously bound
// the refine role's toolset, which declares neither lookup tool, so the
// sub-skill could not call the tools its prompt tells it to call.
export function buildResearchSubgraph(
  options: ResearchSubgraphOptions = {},
) {
  const model = options.model ?? getModel("refine");
  const tools =
    options.tools ??
    (options.toolDeps !== undefined
      ? bindRoleTools("research", options.toolDeps, options.policyGate)
      : roleTools);
  const checkpointer = options.checkpointer;
  const retryOptions = { retryDelayMs: options.retryDelayMs ?? 5_000 };

  return new StateGraph({ state: ResearchSubgraphStateSchema })
    .addNode("toolLoop", (state) =>
      toolLoopNode(model, tools, state, retryOptions),
    )
    .addEdge(START, "toolLoop")
    .addEdge("toolLoop", END)
    .compile(checkpointer ? { checkpointer } : undefined);
}

export interface ResearchSubgraphOptions {
  model?: LanguageModel;
  tools?: ToolSet;
  toolDeps?: ToolDeps;
  policyGate?: PolicyGate;
  retryDelayMs?: number;
  checkpointer?: BaseCheckpointSaver;
}
