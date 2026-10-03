// Research subgraph (ADR-0017; ticket ##). Produces a typed
// ResearchArtifact envelope covering external dependencies, codebase
// anchors, implementation recommendations, and ADR-compliance notes.
// Called from dsf-refine via skill_run; runs in-process; no new
// state, no new dispatch entry.
import { ToolLoopAgent, Output, type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../skills/dsf-research/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { DispatchEnvelopeSchema } from "../../envelope.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import { withTransientRetry } from "../transient-retry.ts";
import { ResearchArtifactSchema } from "../../../../skills/dsf-research/schemas.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export const ResearchSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  envelope: DispatchEnvelopeSchema.nullable(),
  research_artifact: z.unknown().nullable().default(null),
});

export type ResearchSubgraphState = z.infer<typeof ResearchSubgraphStateSchema>;

export interface ResearchSubgraphOptions {
  model?: LanguageModel;
  tools?: ToolSet;
  toolDeps?: ToolDeps;
  policyGate?: PolicyGate;
  retryDelayMs?: number;
  checkpointer?: BaseCheckpointSaver;
}

const TOOL_LOOP_PROMPT =
  "Produce a typed ResearchArtifact envelope for the ticket.\n\n" +
  "The ResearchArtifact envelope MUST contain four arrays:\n" +
  "  - external_dependencies: libraries the ticket uses, each with\n" +
  "    { name, context7_id (or null if not found), version (or null),\n" +
  "    why (1-sentence role in this ticket), surface (API surface\n" +
  "    the implementer will touch, or null) }.\n" +
  "  - codebase_anchors: files / modules / patterns in the repo this\n" +
  "    ticket touches, each with { path, role (1-sentence),\n" +
  "    lines (line range, or null) }.\n" +
  "  - recommendations: implementation guidance grounded in\n" +
  "    library / API knowledge, each with { topic, advice (1-3\n" +
  "    sentences), rationale (1-sentence why), source_url (web source\n" +
  "    URL or null) }.\n" +
  "  - adr_compliance: per-ADR check, each with { adr_id (format\n" +
  "    ADR-NNNN), status ('compliant' | 'violation' | 'ambiguous'),\n" +
  "    detail }.\n\n" +
  "Use read_file, search_files, search_content for repo scan.\n" +
  "Use context7_query for library metadata.\n" +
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
): Promise<Partial<ResearchSubgraphState>> {
  // Research is read-only — strip write-capable tools defensively even
  // though RoleTooling already omits them.
  const readOnlyTools: ToolSet = Object.fromEntries(
    Object.entries(tools).filter(([name]) => !name.endsWith("_patch")),
  );
  const agent = new ToolLoopAgent({
    model,
    tools: readOnlyTools,
    instructions: state.prompt,
    output: Output.object({ schema: ResearchArtifactSchema }),
  });
  const result = await withTransientRetry(
    () => agent.generate({ prompt: TOOL_LOOP_PROMPT }),
    retry,
  );
  return { research_artifact: result.output };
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