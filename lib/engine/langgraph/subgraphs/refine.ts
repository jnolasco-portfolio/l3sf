// Refine subgraph (spec US 5/8/9/39; ticket 05). Migrates the `refine`
// role from the legacy opencode subprocess to a LangGraph subgraph.
// Produces a durable spec sidecar (`<ticket>.spec.md`) and stamps a
// `kind: "refine"` envelope validated by `RefineAnalysisSchema`.
import { ToolLoopAgent, Output, type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../skills/dsf-refine/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { DispatchEnvelopeSchema } from "../../envelope.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import { withTransientRetry } from "../transient-retry.ts";
import { buildRefineAnalysis } from "../../../refine-analysis.ts";
import { serializeRefineSpec } from "../../../refine-spec.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export const RefineSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The typed envelope the toolLoop node produces (Phase 2).
  envelope: DispatchEnvelopeSchema.nullable(),
  spec_path: z.string().nullable().default(null),
  // The T06 round count the dispatch is currently processing. The dispatch
  // computes this from the ticket's audit log (`auditEvents.filter(T06).length
  // + 1`) and passes it to the subgraph; the emit node stamps it onto the
  // spec.md frontmatter as `iter` so the spec-probe seam can match the
  // on-disk file's iter against the dispatch's current iter on a subsequent
  // T06 (ADR-0020). Optional for backward compat with tests that don't set
  // it; the emit falls back to the count from the frontmatter when absent.
  current_iter: z.string().nullable().default(null),
});

export type RefineSubgraphState = z.infer<typeof RefineSubgraphStateSchema>;

export interface RefineSubgraphOptions {
  model?: LanguageModel;
  tools?: ToolSet;
  toolDeps?: ToolDeps;
  policyGate?: PolicyGate;
  retryDelayMs?: number;
  checkpointer?: BaseCheckpointSaver;
  // Dispatch-side T06 round count. Optional; when absent the emit falls back
  // to reading the existing frontmatter iter.
  currentIter?: string;
}

const TOOL_LOOP_PROMPT =
  "Read the feature spec (from the prompt context / ticket), refine it, " +
  "write the spec sidecar file at .scratch/<feature>/spec.md, and return your final typed envelope.\n\n" +
  "Lift path (ADR-0018): if the ticket body has a ## Spec block with the 18 sections, " +
  "lift from the body (body-lift). If the ticket body has a **Source:** field, " +
  "open the file at **Source:** and lift from there (source-pointer-lift). " +
  "If neither surface is present, propose needs-info (T07).\n\n" +
  "Research phase (ADR-0017): call skill_run('dsf-research', { ticket_id, feature, " +
  "sections: [...18 names...] }) and embed the resulting artifact into the matching " +
  "spec.md sections. Skip when the ticket carries **Research: false**.\n\n" +
  "CRITICAL: The refine_analysis.elements array MUST include ALL of these elements:\n" +
  "problem_statement, proposed_solution, out_of_scope, user_stories,\n" +
  "functional_requirements, non_functional_requirements, testing_strategy,\n" +
  "testable_acceptance_criteria, edge_cases, error_handling_requirements,\n" +
  "external_dependencies, codebase_anchors, data_and_migration_considerations,\n" +
  "security_and_privacy_considerations, observability_requirements,\n" +
  "rollback_considerations, applicable_adrs, open_questions.\n" +
  "Do NOT omit any element — all 18 are required.";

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

// The spec body the Refine Sub-agent already wrote to disk during the tool
// loop, or `null` when it wrote nothing (or the file is unreadable). Emit reads
// this instead of rebuilding the file from the envelope, so the content the
// sub-agent produced survives.
function readSpecBody(specPath: string, cwd: string): string | null {
  try {
    const content = readFileSync(join(cwd, specPath), "utf8");
    return content.trim().length > 0 ? content : null;
  } catch {
    return null;
  }
}

// Reads the on-disk spec.md as a string for frontmatter inspection. Returns
// `null` when the file is missing or unreadable. ADR-0020: the emit node
// reads the existing `iter` so a re-refine (T09 round) preserves the round
// count instead of resetting to 1.
function readSpecFile(specPath: string, cwd: string): string | null {
  try {
    return readFileSync(join(cwd, specPath), "utf8");
  } catch {
    return null;
  }
}

// Pulls a single frontmatter key out of an already-serialized spec string.
// Returns `null` when the frontmatter block is absent or the key is missing.
// Used to read the existing `iter` from a previously-written spec.md.
function readFrontmatterValue(content: string, key: string): string | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(content);
  if (match === null || match[1] === undefined) return null;
  const pattern = new RegExp(`^${key}\\s*:\\s*(.*?)\\s*$`, "m");
  const fieldMatch = pattern.exec(match[1]);
  if (fieldMatch === null || fieldMatch[1] === undefined) return null;
  let value = fieldMatch[1].trim();
  if (value.length >= 2 && value[0] === '"' && value[value.length - 1] === '"') {
    value = value.slice(1, -1);
  }
  return value;
}

async function toolLoopNode(model: LanguageModel, tools: ToolSet, state: RefineSubgraphState, retry: { retryDelayMs?: number }) {
  const agent = new ToolLoopAgent({
    model,
    tools,
    instructions: state.prompt + "\n\nCRITICAL: Your final envelope MUST have kind: \"refine\". Do NOT return kind: \"ci\", \"triage\", or any other kind.",
    output: Output.object({ schema: DispatchEnvelopeSchema }),
  });
  let result;
  try {
    result = await withTransientRetry(
      () => agent.generate({ prompt: TOOL_LOOP_PROMPT }),
      retry,
    );
  } catch (err) {
    // If the LLM consistently produces wrong kinds, inject a corrective prompt
    const correctiveAgent = new ToolLoopAgent({
      model,
      tools,
      instructions: state.prompt + "\n\nCRITICAL CORRECTION: You previously returned the wrong envelope kind. The correct kind for this worker is \"refine\". Retry now and ensure kind is exactly \"refine\".",
      output: Output.object({ schema: DispatchEnvelopeSchema }),
    });
    result = await withTransientRetry(
      () => correctiveAgent.generate({ prompt: TOOL_LOOP_PROMPT }),
      retry,
    );
  }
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
  const initialIter = options.currentIter ?? null;

  return new StateGraph({ state: RefineSubgraphStateSchema })
    .addNode("toolLoop", (state) => toolLoopNode(model, tools, state, retryOptions))
    .addNode("emit", async (state) => {
      const envelope = state.envelope;
      if (envelope === null) throw new Error("refine subgraph: emit reached with no envelope");
      const feature = getFeatureFromPrompt(state.prompt);
      const cwd = state.cwd ?? ".";
      const specFilePath = feature
        ? `.scratch/${feature}/spec.md`
        : state.spec_path ?? ".scratch/unknown/spec.md";
      const refineAnalysis = (envelope as any).refine_analysis ?? { spec_version: "1.0.0", acceptance_criteria_version: "1.0.0", elements: [] };
      // Auto-correct envelope kind if needed (BUG-10 pattern; mirrors the
      // verify/review kind correction). When flipping kind, also inject a valid
      // refine_analysis: a triage/ci-shaped envelope never carries one, and the
      // corrected envelope must still satisfy RefineEnvelopeSchema.
      const correctedEnvelope = envelope.kind !== "refine"
        ? {
            ...envelope,
            kind: "refine",
            refine_analysis: (envelope as any).refine_analysis ?? buildRefineAnalysis({
              spec_path: specFilePath,
              spec_version: "1.0.0",
              acceptance_criteria_version: "1.0.0",
              elements: [],
            }),
          }
        : envelope;
      // Iter resolution (ADR-0020): prefer the dispatch's current iter when
      // the dispatch provided one; otherwise fall back to the iter already
      // in the on-disk spec.md's frontmatter (re-refine of a previously-
      // written spec preserves the round count). If neither is present,
      // default to "1" so the spec is parseable; the spec-probe seam treats
      // "1" the same as any other iter.
      const existingSpec = readSpecFile(specFilePath, cwd);
      const iter =
        state.current_iter ??
        (existingSpec !== null
          ? readFrontmatterValue(existingSpec, "iter")
          : null) ??
        "1";
      const specContent = serializeRefineSpec({
        spec_version: refineAnalysis.spec_version,
        acceptance_criteria_version: refineAnalysis.acceptance_criteria_version,
        iter,
        body: readSpecBody(specFilePath, cwd) ?? "",
      });
      try {
        writeSpecSidecar(specFilePath, specContent, cwd);
      } catch {
        // Sidecar write is non-blocking.
      }
      return { envelope: correctedEnvelope };
    })
    .addEdge(START, "toolLoop")
    .addEdge("toolLoop", "emit")
    .addEdge("emit", END)
    .compile(checkpointer ? { checkpointer } : undefined);
}
