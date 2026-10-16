// CI subgraph (spec ID #13; ticket 10; ci-audit-trail/02). Deterministic
// LangGraph subgraph for the Engine path, with an optional `explain` node
// that layers LLM-side narration on top of the deterministic verdict.
//
// Four-node StateGraph:
//
//   run      → executes CiStepDefinition[] via runCi (no LLM)
//   classify → calls recommendCiAnalysis to produce the CiAnalysis (no LLM)
//   emit     → returns the envelope with the deterministic verdict (no LLM)
//   explain  → OPTIONAL. When `options.model` is provided, calls
//              `runTypedToolLoop` with the prompt at
//              `lib/engine/langgraph/prompts/dsf-ci.md` and overrides
//              `ci_analysis.reason` (and optionally populates `feedback`).
//              When `options.model` is absent (the default — most tests,
//              the replay harness, and any off-engine caller), this node
//              is a no-op pass-through and the deterministic envelope
//              stands unchanged.
//
// Invariants (ticket ci-audit-trail/02 AC4 + AC5):
//   - `explain` cannot mutate `result`, `failure_classification`, or
//     `steps[]`. Those are written by `classify` / `emit` and stay
//     authoritative. The Orchestrator's step-9f guard continues to
//     read the deterministic `failure_classification` to choose T13 /
//     T14 / T16.
//   - The audit actor stays `dsf-orchestrator` per ADR-0008; the
//     explain node does not change the envelope's `agent` field.
//
// The Engine remains the agent (ADR-0023): the LLM narrates the
// deterministic verdict, it does not decide it.
import { type LanguageModel } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { BaseSubgraphStateSchema } from "../state.ts";
import { parseRolePromptSections } from "../role-prompt-sections.ts";
import { runTypedToolLoop } from "../typed-tool-loop.ts";
import {
  DispatchEnvelopeSchema,
  ExplainOverrideSchema,
  type ExplainOverride,
} from "../../envelope.ts";
import {
  recommendCiAnalysis,
  validateCiAnalysis,
  type CiAnalysis,
} from "../../../ci-classification.ts";
import { runCi, type CiStepDefinition } from "../../../ci-runner.ts";
import type { Envelope } from "../../envelope.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

export type CiSubgraphState = z.infer<typeof CiSubgraphStateSchema>;

export const CiSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  ci_analysis: z.any().nullable().default(null),
  envelope: DispatchEnvelopeSchema.nullable(),
  // Raw CiStepResult[] from the run node, consumed by the classify node.
  steps_results: z.array(z.any()).nullable().default(null),
});

export interface CiSubgraphOptions {
  // The CI recipe to run. Production callers derive this from the project's
  // package.json via `ciStepsFromPackage`; tests inject a literal recipe.
  steps?: readonly CiStepDefinition[];
  // Working directory for the CI steps. Defaults to the state's `cwd`.
  cwd?: string;
  // Sqlite checkpointer (ticket 11). When provided, the subgraph is compiled
  // with `compile({ checkpointer })` so run state persists to Sqlite and a
  // crashed process can resume from the last checkpoint.
  checkpointer?: BaseCheckpointSaver;
  // LLM used by the optional `explain` node. When provided, the subgraph
  // runs the LLM-side narration step after `emit`. When absent (the
  // default), `explain` is a no-op pass-through and the deterministic
  // envelope stands unchanged. The replay harness, all in-tree tests,
  // and any off-engine caller that doesn't wire a model get the
  // pre-existing deterministic behavior.
  model?: LanguageModel;
}

async function runNode(
  options: CiSubgraphOptions,
  state: CiSubgraphState,
) {
  const cwd = options.cwd ?? state.cwd;
  const steps = options.steps ?? [];
  const results = steps.length > 0
    ? await runCi(steps, cwd)
    : [];
  // Persist the raw step results on the state for the classify node.
  return { steps_results: results } as Partial<CiSubgraphState>;
}

function classifyNode(state: CiSubgraphState) {
  const stepsResults = (state as any).steps_results as Array<unknown> | undefined;
  if (!Array.isArray(stepsResults) || stepsResults.length === 0) {
    // No steps to run — treat as a passed run with no classifications
    // (the caller is expected to provide steps; this is a safety net).
    // Bug 04 follow-up: the reason distinguishes "caller supplied an
    // empty recipe" from "the target has no package.json to derive a
    // recipe from", so an operator reviewing the audit can tell which
    // path fired.
    const emptyAnalysis: CiAnalysis = {
      result: "passed",
      failure_classification: null,
      reason: "no recipe: target has no package.json with scripts; CI skipped",
      steps: [],
    };
    return { ci_analysis: emptyAnalysis };
  }
  const analysis = recommendCiAnalysis(
    stepsResults as Parameters<typeof recommendCiAnalysis>[0],
  );
  // Validate before emit so a schema-inconsistent analysis is caught here.
  const validated = validateCiAnalysis(analysis);
  if (!validated.ok) {
    throw new Error(
      `ci subgraph: recommendCiAnalysis produced an invalid CiAnalysis: ` +
      validated.issues.map((i) => `${i.path}: ${i.message}`).join("; "),
    );
  }
  return { ci_analysis: validated.result };
}

function emitNode(state: CiSubgraphState) {
  const analysis = state.ci_analysis as CiAnalysis | null;
  if (analysis === null) {
    return { envelope: null };
  }
  const passed = analysis.result === "passed";
  const status = passed ? "succeeded" : "failed";
  // proposed_state mirrors the T13/T14/T16 split:
  //   passed                -> T13 -> ready-for-review
  //   failed (retryable)    -> T14 -> ready-to-implement
  //   failed (human-only)   -> T16 -> awaiting-human-decision
  // The Orchestrator's step-9f guard re-validates the proposed transition
  // against the failure classification, so we choose the conservative
  // default here (T14 for any failure) and let the guard downgrade to T16
  // when the classification is human-only.
  const proposedState = passed
    ? "ready-for-review"
    : "ready-to-implement";

  const envelope: Envelope = {
    operation_id: state.operation_id,
    ticket_id: "unknown",
    agent: "dsf-orchestrator",
    status,
    proposed_state: proposedState,
    current_state_observed: "ready-for-ci",
    reason: analysis.reason,
    output_artifacts: [
      {
        artifact_id: "ci-test-report",
        type: "test-report" as const,
        uri: "inline://ci-test-report",
        content_sha256: "ci-run",
        created_at: new Date().toISOString(),
      },
      {
        artifact_id: "ci-build-log",
        type: "build-log" as const,
        uri: "inline://ci-build-log",
        content_sha256: "ci-run",
        created_at: new Date().toISOString(),
      },
    ],
    evidence_refs: [{ artifact_id: "ci-test-report" }, { artifact_id: "ci-build-log" }],
    warnings: [],
    errors: [],
    created_at: new Date().toISOString(),
    kind: "ci",
    ci_analysis: analysis,
  } as Envelope;
  return { envelope };
}

async function explainNode(
  model: LanguageModel | undefined,
  state: CiSubgraphState,
): Promise<Partial<CiSubgraphState>> {
  // No model wired → deterministic envelope stands. This is the
  // default path for tests, the replay harness, and any off-engine
  // caller that doesn't thread a model.
  if (model === undefined) {
    return {};
  }
  const envelope = state.envelope;
  if (envelope === null || envelope.kind !== "ci") {
    return {};
  }
  // Read the prompt at lib/engine/langgraph/prompts/dsf-ci.md and parse
  // its named sections. The CI prompt has no `## Phase-1 user prompt`
  // section (CI is intentionally outside the PhaseUserRoles set per
  // ticket 02 of `.scratch/role-prompt-source-of-truth/`); the entire
  // body resolves to the `system` slot.
  const promptText = await readCiPrompt();
  const sections = parseRolePromptSections(promptText);
  const userMessage = JSON.stringify({
    ci_analysis: envelope.ci_analysis,
    deterministic_reason: envelope.ci_analysis.reason,
  }, null, 2);
  let override: ExplainOverride;
  try {
    override = await runTypedToolLoop({
      model,
      tools: {},
      instructions: sections.system,
      prompt: userMessage,
      schema: ExplainOverrideSchema,
      role: "ci",
    });
  } catch (err) {
    // A parse failure or transient retry exhaustion surfaces as the
    // envelope standing on its deterministic `reason` — never silent
    // mutation, never a thrown abort of the dispatch.
    return {};
  }
  // Mutate only the fields the explain node owns. The deterministic
  // `result` / `failure_classification` / `steps[]` are NOT touched
  // (ticket ci-audit-trail/02 AC5).
  const nextEnvelope: Envelope = {
    ...envelope,
    reason: override.reason,
    feedback: override.feedback,
  };
  const nextCiAnalysis: CiAnalysis = {
    ...envelope.ci_analysis,
    reason: override.reason,
  };
  return {
    envelope: { ...nextEnvelope, ci_analysis: nextCiAnalysis },
    ci_analysis: nextCiAnalysis,
  };
}

// Read the CI role prompt from disk. Module-load cached so we don't hit
// the filesystem on every CI run.
let ciPromptCache: string | null = null;
async function readCiPrompt(): Promise<string> {
  if (ciPromptCache !== null) return ciPromptCache;
  const { readFile } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  const { dirname, join } = await import("node:path");
  // Resolve relative to this module so the path is stable regardless
  // of caller cwd.
  const here = dirname(fileURLToPath(import.meta.url));
  ciPromptCache = await readFile(join(here, "../../prompts/dsf-ci.md"), "utf8");
  return ciPromptCache;
}

export function buildCiSubgraph(options: CiSubgraphOptions = {}) {
  const checkpointer = options.checkpointer;
  const model = options.model;
  return new StateGraph({ state: CiSubgraphStateSchema })
    .addNode("run", (state) => runNode(options, state))
    .addNode("classify", (state) => classifyNode(state))
    .addNode("emit", (state) => emitNode(state))
    .addNode("explain", (state) => explainNode(model, state))
    .addEdge(START, "run")
    .addEdge("run", "classify")
    .addEdge("classify", "emit")
    .addEdge("emit", "explain")
    .addEdge("explain", END)
    .compile(checkpointer ? { checkpointer } : undefined);
}
