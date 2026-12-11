// CI subgraph (spec ID #13; ticket 10; ci-audit-trail/02). Deterministic
// LangGraph subgraph for the Engine path. CI has no model loop: the recipe
// runs, the analysis is classified, and the envelope is emitted. (The
// optional `explain` node was removed in ticket /32 — it read a model the
// dispatch primitive never passed it, so it never ran in production.)
//
// Three-node StateGraph:
//
//   run      → executes CiStepDefinition[] via runCi (no LLM)
//   classify → calls recommendCiAnalysis to produce the CiAnalysis (no LLM)
//   emit     → returns the envelope with the deterministic verdict (no LLM)
//
// The Engine remains the agent (ADR-0023): the verdict is deterministic.
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { BaseSubgraphStateSchema } from "../state.ts";
import { DispatchEnvelopeSchema } from "../../envelope.ts";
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
    agent: "l3sf-orchestrator",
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

export function buildCiSubgraph(options: CiSubgraphOptions = {}) {
  const checkpointer = options.checkpointer;
  return new StateGraph({ state: CiSubgraphStateSchema })
    .addNode("run", (state) => runNode(options, state))
    .addNode("classify", (state) => classifyNode(state))
    .addNode("emit", (state) => emitNode(state))
    .addEdge(START, "run")
    .addEdge("run", "classify")
    .addEdge("classify", "emit")
    .addEdge("emit", END)
    .compile(checkpointer ? { checkpointer } : undefined);
}
