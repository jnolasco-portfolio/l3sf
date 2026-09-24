// Refine subgraph (spec US 5/8/9/39; ticket 05). Migrates the `refine`
// role from the legacy opencode subprocess to a LangGraph subgraph.
// Produces a durable spec sidecar (`<ticket>.spec.md`) and stamps a
// `kind: "refine"` envelope validated by `RefineAnalysisSchema`.
import { ToolLoopAgent, Output, type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../skills/refine/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { DispatchEnvelopeSchema } from "../../envelope.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import { withTransientRetry } from "../transient-retry.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export const RefineSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The typed envelope the toolLoop node produces (Phase 2).
  envelope: DispatchEnvelopeSchema.nullable(),
  spec_path: z.string().nullable().default(null),
});

export type RefineSubgraphState = z.infer<typeof RefineSubgraphStateSchema>;

export interface RefineSubgraphOptions {
  model?: LanguageModel;
  tools?: ToolSet;
  toolDeps?: ToolDeps;
  policyGate?: PolicyGate;
  retryDelayMs?: number;
  checkpointer?: BaseCheckpointSaver;
}

const TOOL_LOOP_PROMPT =
  "Read the feature spec (from the prompt context / ticket), refine it, " +
  "write the spec sidecar file at .scratch/<feature>/spec.md, and return your final typed envelope.";

function getFeatureFromPrompt(prompt: string): string | undefined {
  const m = prompt.match(/feature:\s*([\w\-]+)/);
  return m ? m[1] : undefined;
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

async function toolLoopNode(model: LanguageModel, tools: ToolSet, state: RefineSubgraphState, retry: { retryDelayMs?: number }) {
  const agent = new ToolLoopAgent({
    model,
    tools,
    instructions: state.prompt,
    output: Output.object({ schema: DispatchEnvelopeSchema }),
  });
  const result = await withTransientRetry(
    () => agent.generate({ prompt: TOOL_LOOP_PROMPT }),
    retry,
  );
  return { envelope: result.output };
}

export function buildRefineSubgraph(options: RefineSubgraphOptions = {}) {
  const model = options.model ?? getModel("refine");
  const tools =
    options.tools ??
    (options.toolDeps !== undefined
      ? bindRoleTools("refine", options.toolDeps, options.policyGate)
      : roleTools);
  const checkpointer = options.checkpointer;
  const retryOptions = { retryDelayMs: options.retryDelayMs ?? 5_000 };

  return new StateGraph({ state: RefineSubgraphStateSchema })
    .addNode("toolLoop", (state) => toolLoopNode(model, tools, state, retryOptions))
    .addNode("emit", async (state) => {
      const envelope = state.envelope;
      if (envelope === null) throw new Error("refine subgraph: emit reached with no envelope");
      if (envelope.kind !== "refine") {
        throw new Error(
          `refine tool loop must return a kind: "refine" envelope, got kind: "${envelope.kind}"`,
        );
      }
      const feature = getFeatureFromPrompt(state.prompt);
      const cwd = state.cwd ?? ".";
      const specFilePath = feature
        ? `.scratch/${feature}/spec.md`
        : state.spec_path ?? ".scratch/unknown/spec.md";
      const refineAnalysis = envelope.refine_analysis;
      const specContent = `# Specification\n\nSpec Version: ${refineAnalysis.spec_version}\n` +
        `Acceptance Criteria: ${refineAnalysis.acceptance_criteria_version}\n\n` +
        `Elements Required: ${refineAnalysis.elements.join(", ")}\n`;
      try {
        writeSpecSidecar(specFilePath, specContent, cwd);
      } catch {
        // Sidecar write is non-blocking.
      }
      return { envelope };
    })
    .addEdge(START, "toolLoop")
    .addEdge("toolLoop", "emit")
    .addEdge("emit", END)
    .compile(checkpointer ? { checkpointer } : undefined);
}
