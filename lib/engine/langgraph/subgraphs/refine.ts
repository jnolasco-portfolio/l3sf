// Refine subgraph (spec US 5/8/9/39; original ticket 05; migration ticket 05).
// Migrates the `refine` role from the legacy opencode subprocess to a
// LangGraph subgraph. Produces a durable spec sidecar
// (`<ticket>.spec.md`) and stamps a `kind: "refine"` envelope validated
// by `RefineEnvelopeSchema`. The tool-loop is driven by the shared
// two-phase helper (ADR-0026); phase 1 uses the role's tools, phase 2
// parses the flat per-role arm. The previous bespoke corrective agent
// and emit-side kind auto-correct are removed (dead under the flat-arm
// schema: a wrong kind literal fails phase 2's `NoObjectGeneratedError`
// before emit).
//
// The role-prompt user-prompt and corrective-prompt text lives in
// `lib/engine/langgraph/prompts/dsf-refine.md` under `## Phase-1 user
// prompt` and `## Corrective prompt (phase-2 parse failure)`
// respectively (migration ticket 05). The `## Phase-1 user prompt`
// section uses the single placeholder `{{SPEC_PATH}}` for the
// feature-scoped spec path; this subgraph substitutes it before the
// prompt reaches the Sub-agent.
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
import { parseRolePromptSections } from "../role-prompt-sections.ts";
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

// The single placeholder the role prompt's `## Phase-1 user prompt`
// section uses for the feature-scoped spec path. The audit in
// `tests/agent-frontmatter-audit.test.ts` allowlists it explicitly.
const SPEC_PATH_PLACEHOLDER = "{{SPEC_PATH}}";

function getFeatureFromPrompt(prompt: string): string | undefined {
  // The dispatch context block renders `- feature_slug: <slug>`
  // (`lib/engine/verbs/dispatch.ts` `renderPromptArgs`). Match that exact
  // line. The previous pattern `/feature:\s*([\w\-]+)/` never matched this
  // key — the character after `feature` is `_`, not `:` — so every refine
  // dispatch fell through to `.scratch/unknown/spec.md` and the canonical
  // `.scratch/<feature>/spec.md` was never written by the engine. That
  // defeats the fix from 4569164 ("keep refine spec writes under
  // `.scratch/`", ticket 18 / spec-path-misplacement): on a T07 refusal the
  // emit node still created a stray `.scratch/unknown/spec.md`.
  const m = prompt.match(/^- feature_slug:[ \t]*([\w.-]+)[ \t]*$/m);
  return m ? m[1] : undefined;
}

// Render the user prompt section by substituting the spec-path
// placeholder. When the role .md file lacks a `## Phase-1 user prompt`
// section (legacy fixtures, cassettes), pass `undefined` so the helper
// keeps its no-user-prompt behavior — implement.ts parity for the
// end-to-end path that bypasses the .md.
function renderUserPrompt(userSection: string | undefined, specPath: string): string | undefined {
  if (userSection === undefined) return undefined;
  return userSection.includes(SPEC_PATH_PLACEHOLDER)
    ? userSection.replaceAll(SPEC_PATH_PLACEHOLDER, specPath)
    : userSection;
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

  const sections = parseRolePromptSections(state.prompt);
  const promptForModel = renderUserPrompt(sections.user, specPath);
  const envelope = await runTypedToolLoop({
    model,
    tools,
    instructions: sections.system,
    prompt: promptForModel ?? sections.system,
    schema: RoleEnvelopeSchema["refine"],
    retry,
    correctivePrompt: sections.corrective,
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
      // When the envelope ships a `specification` artifact that declares its
      // own location (a real `uri`, or a canonical `content_sha256` with no
      // inline content), the dispatch verb's `hydrateSpecArtifacts` owns the
      // on-disk file: it writes the worker's claimed path and the canonical
      // fallback must stay absent. The emit node is a second writer, so it
      // must stand down in that case — two writers produced two specs (the
      // worker's path plus a stray canonical one). The dispatch-verb tests
      // pin that the fallback stays absent when the worker declares a spec
      // location.
      const workerDeclaresSpecLocation = refineEnvelope.output_artifacts.some(
        (artifact) => {
          if (artifact.type !== "specification") return false;
          const withUri = artifact as { uri?: unknown };
          const hasRealUri =
            typeof withUri.uri === "string" &&
            withUri.uri.length > 0 &&
            !withUri.uri.startsWith("inline://");
          const withContent = artifact as { content?: unknown; content_sha256?: unknown };
          const hasInlineContent =
            typeof withContent.content === "string" &&
            withContent.content.length > 0;
          const hasSha =
            typeof withContent.content_sha256 === "string" &&
            withContent.content_sha256.length > 0;
          return hasRealUri || (hasSha && !hasInlineContent);
        },
      );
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
      // The emit node writes the durable spec only when the run actually
      // produced one. A T07 refusal (`needs-info`: the ticket named no
      // source, so the Sub-agent lifted nothing) still carries a
      // `refine_analysis` — the flat arm schema requires it — so the
      // outcome, not the analysis, decides. Writing a version-less empty
      // spec on a refusal polluted the feature dir with a file that later
      // readers (`dsf_to_tickets`, the spec probe) must then ignore.
      const producesSpec = refineEnvelope.proposed_state === "spec-awaiting-human";
      try {
        if (producesSpec && !workerDeclaresSpecLocation) {
          writeSpecSidecar(specFilePath, specContent, cwd);
        }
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
