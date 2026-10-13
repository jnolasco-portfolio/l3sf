// Refine subgraph (spec US 5/8/9/39; ticket 05). Migrates the `refine`
// role from the legacy opencode subprocess to a LangGraph subgraph.
// Produces a durable spec sidecar (`<ticket>.spec.md`) and stamps a
// `kind: "refine"` envelope validated by `RefineEnvelopeSchema`. The
// tool-loop is driven by the shared two-phase helper (ADR-0026); phase 1
// uses the role's tools, phase 2 parses the flat per-role arm. The
// previous bespoke corrective agent and emit-side kind auto-correct are
// removed (dead under the flat-arm schema: a wrong kind literal fails
// phase 2's `NoObjectGeneratedError` before emit).
import { type LanguageModel, type ToolSet } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { getModel } from "../../../ai/provider.ts";
import { roleTools } from "../../../../skills/dsf-refine/tools-bind.ts";
import { bindRoleTools } from "../role-tools.ts";
import { runTypedToolLoop } from "../typed-tool-loop.ts";
import {
  DispatchEnvelopeSchema,
  RoleEnvelopeSchema,
  type RefineEnvelope,
} from "../../envelope.ts";
import { BaseSubgraphStateSchema } from "../state.ts";
import { mergePriorChangelog, serializeRefineSpec } from "../../../refine-spec.ts";
import type { ToolDeps } from "../../seams/tools.ts";
import type { PolicyGate } from "../../seams/policy-gate.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export const RefineSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // The typed envelope the toolLoop node produces (Phase 2: flat per-role
  // arm). See triage.ts for the union-vs-arm type rationale.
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

// The spec path is rendered per-invocation (ticket 18 / spec-path-
// misplacement). Earlier versions shipped the literal string
// ".scratch/<feature>/spec.md" and trusted the Sub-agent to substitute
// `<feature>` itself; in practice the model dropped the `.scratch/`
// prefix and wrote to `<feature>/spec.md`, leaving a stray at the wrong
// path. The engine now renders the path to a concrete relative path
// before passing the prompt to the Sub-agent, so the agent sees a
// verbatim string to copy into its `write` tool call.
function buildToolLoopPrompt(specPath: string): string {
  return (
    "Read the feature spec (from the prompt context / ticket), refine it, " +
    `write the spec sidecar file at ${specPath}, and return your final typed envelope.\n\n` +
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
    "Do NOT omit any element — all 18 are required."
  );
}

// Corrective prompt (ADR-0026 §2 + refine's previous bespoke corrective
// semantics). On phase-2 parse failure (NoObjectGeneratedError), the
// helper re-runs phase 2 with this appended. Phase 1 is not re-run.
const REFINE_CORRECTIVE_PROMPT =
  "CRITICAL CORRECTION: Your previous output failed schema validation. " +
  "The correct envelope kind for this worker is \"refine\". Re-emit a single " +
  "flat JSON object that satisfies the Refine envelope schema, with " +
  "kind: \"refine\" and a complete refine_analysis.";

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
  // Render the spec path with the actual feature slug before the prompt
  // reaches the Sub-agent. The Sub-agent's `write` tool resolves relative
  // paths against the worker's cwd; an unrendered `.scratch/<feature>/`
  // placeholder historically caused the agent to drop the prefix and
  // write to `<feature>/spec.md` (ticket 18 / spec-path-misplacement).
  const feature = getFeatureFromPrompt(state.prompt);
  const specPath = feature
    ? `.scratch/${feature}/spec.md`
    : ".scratch/unknown/spec.md";
  const envelope = await runTypedToolLoop({
    model,
    tools,
    // Kind-literal reminder; with the flat arm schema the model is
    // expected to return kind: "refine" anyway, and a wrong kind is
    // rejected at phase-2 parse.
    instructions: state.prompt + "\n\nCRITICAL: Your final envelope MUST have kind: \"refine\". Do NOT return kind: \"ci\", \"triage\", or any other kind.",
    prompt: buildToolLoopPrompt(specPath),
    schema: RoleEnvelopeSchema["refine"],
    retry,
    correctivePrompt: REFINE_CORRECTIVE_PROMPT,
  });
  return { envelope };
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
      // The flat per-role arm schema (ADR-0026) guarantees `kind: "refine"`
      // by the time we reach emit; the state envelope type is the union for
      // downstream-consumer compatibility, so we narrow here.
      const refineEnvelope = envelope as RefineEnvelope;
      const feature = getFeatureFromPrompt(state.prompt);
      const cwd = state.cwd ?? ".";
      const specFilePath = feature
        ? `.scratch/${feature}/spec.md`
        : state.spec_path ?? ".scratch/unknown/spec.md";
      const refineAnalysis = refineEnvelope.refine_analysis;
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
        // Preserve the prior `## Changelog` trail across refine rounds
        // (ADR-0015 / QA bug 07 — refine-changelog-overwrite). The
        // Sub-agent's tool-loop write replaces the on-disk spec body and
        // does not reliably carry the changelog entries, so the emit node
        // re-emits them from the pre-write `existingSpec` snapshot.
        body: mergePriorChangelog(existingSpec, readSpecBody(specFilePath, cwd) ?? ""),
      });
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
