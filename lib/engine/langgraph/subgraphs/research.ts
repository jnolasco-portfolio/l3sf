// Research subgraph (ADR-0017). Direct two-phase typed tool loop
// (ADR-0026) against the read-only research toolset. Phase 1 runs the
// agent with `context7_query` and `web_search`; phase 2 parses the final
// `ResearchArtifact` envelope against the flat `ResearchArtifactSchema`.
// research is invoked from dsf-refine via `skill_run('dsf-research', ...)`;
// it is on the `dsf run --feature=hello-world --prompt=...` critical path,
// so it is in scope for the llama.cpp compatibility fix.
import { type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../skills/dsf-research/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { runTypedToolLoop } from "../typed-tool-loop.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import {
  ResearchArtifactSchema,
} from "../../../../skills/dsf-research/schemas.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export const ResearchSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The flat research artifact phase 2 parses from the model. Null until
  // the tool loop completes; if phase 2's parse fails, the node throws
  // and the dispatch refuses.
  research_artifact: ResearchArtifactSchema.nullable(),
});

export type ResearchSubgraphState = z.infer<typeof ResearchSubgraphStateSchema>;

const TOOL_LOOP_PROMPT =
  "Produce a ResearchArtifact envelope for the requested ticket.\n\n" +
  "For each library the ticket names, call context7_query and emit a\n" +
  "matching external_dependencies entry (cap: research_max_results per\n" +
  "library, default 5). If context7 returns nothing, emit context7_id: null,\n" +
  "surface: null — refine proceeds; the implementer does the API discovery.\n" +
  "Use web_search ONLY when context7 returns nothing OR the ticket\n" +
  "explicitly references web-verifiable behavior. Cite source URLs\n" +
  "for any web-derived recommendations.\n\n" +
  "Never call write_file or apply_patch; research is read-only.\n" +
  "Never invent libraries, file paths, or ADR ids. If a query\n" +
  "returns nothing, emit null fields with an empty array entry.";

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
  const research_artifact = await runTypedToolLoop({
    model,
    tools: readOnlyTools,
    instructions: state.prompt,
    prompt: TOOL_LOOP_PROMPT,
    schema: ResearchArtifactSchema,
    retry,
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
export function buildResearchSubgraph(
  options: ResearchSubgraphOptions = {},
) {
  const model = options.model ?? getModel("refine");
  const tools =
    options.tools ??
    (options.toolDeps !== undefined
      ? bindRoleTools("refine", options.toolDeps, options.policyGate)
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
