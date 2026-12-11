// Planner subgraph (spec § Further Notes phase 5; ticket 02). A standalone
// `plan → emit` exerciser of the Vercel AI SDK + LangGraph runtime: the
// `plan` node runs `generateObject` against a typed dispatch-plan Zod schema,
// and the `emit` node turns the plan into the flat `FlattenedEnvelope` the
// rest of dispatch already produces (all per-role analysis slots null,
// `agent: "l3sf-planner"`).
//
// Planner is NOT a workflow role — `ENVELOPE_KINDS` stays at the canonical
// eight and `roleForState` never returns `"planner"`. It exists to exercise
// the runtime in isolation and to give `dispatch.runAgent({role: "planner"})`
// a typed end-to-end path before any worker role migrates (tickets 04-10).
//
// US 5/39: the state annotation here is a pure Zod shape
// (`PlannerSubgraphStateSchema`) — no LangGraph imports leak out.
import { generateObject, type LanguageModel } from "ai";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

import { getModel } from "../../../ai/provider.ts";
import { TICKET_STATES } from "../../../state-machine.ts";
import { BaseSubgraphStateSchema, FlattenedEnvelopeSchema } from "../state.ts";
import type { FlattenedEnvelope } from "../../envelope_impl/transformers.ts";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

// The dispatchable worker roles (spec naming). `planner` lives in this
// schema as an exerciser only; the seven workflow roles are carried by their
// LangGraph subgraphs (`lib/engine/langgraph/subgraphs/`) and listed in
// `lib/engine/langgraph/roles.ts` (`ROLES`). Kept local so the planner schema
// does not couple the langgraph layer to the role vocabulary.
const DISPATCH_ROLE_NAMES = [
  "triage",
  "refine",
  "implement",
  "ci",
  "review",
  "verify",
  "merge",
] as const;

// The typed dispatch plan `generateObject` produces. Fields map onto the
// flattened envelope the emit node stamps.
export const DispatchPlanSchema = z.object({
  // One-line summary of the proposed dispatch; becomes the envelope `reason`.
  summary: z.string().min(1),
  // The ticket the plan applies to.
  ticket_id: z.string().min(1),
  // The ticket state the plan observed; becomes `current_state_observed`.
  current_state_observed: z.enum(TICKET_STATES),
  // The next dispatch action the plan proposes.
  next_step: z.object({
    role: z.enum(DISPATCH_ROLE_NAMES),
    rationale: z.string().min(1),
  }),
});

export type DispatchPlan = z.infer<typeof DispatchPlanSchema>;

export const PlannerSubgraphStateSchema = BaseSubgraphStateSchema.extend({
  // Produced by `plan`, consumed by `emit`. Null until the first node runs.
  dispatch_plan: DispatchPlanSchema.nullable(),
  // The flattened envelope emitted by `emit`.
  envelope: FlattenedEnvelopeSchema.nullable(),
});

export type PlannerSubgraphState = z.infer<typeof PlannerSubgraphStateSchema>;

export interface PlannerSubgraphOptions {
  // Explicit model override (test seam). Defaults to `getModel("planner")`.
  model?: LanguageModel;
  // Sqlite checkpointer (ticket 11). When provided, the subgraph is compiled
  // with `compile({ checkpointer })` so run state persists to Sqlite and a
  // crashed process can resume from the last checkpoint.
  checkpointer?: BaseCheckpointSaver;
}

// Builds (and compiles) the planner subgraph. Tests drive it directly with a
// fixture prompt and a stub model — no CLI, no network.
export function buildPlannerSubgraph(options: PlannerSubgraphOptions = {}) {
  const checkpointer = options.checkpointer;
  const model = options.model ?? getModel("planner");

  return new StateGraph({ state: PlannerSubgraphStateSchema })
    .addNode("plan", async (state: PlannerSubgraphState) => {
      const plan = await runPlanNode(model, state.prompt);
      return { dispatch_plan: plan };
    })
    .addNode("emit", async (state: PlannerSubgraphState) => {
      const plan = state.dispatch_plan;
      if (plan === null) {
        throw new Error(
          "planner subgraph: emit reached with no dispatch plan (plan node did not run or produced null)",
        );
      }
      return { envelope: buildPlannerEnvelope(state, plan) };
    })
    .addEdge(START, "plan")
    .addEdge("plan", "emit")
    .addEdge("emit", END)
    .compile(checkpointer ? { checkpointer } : undefined);
}

async function runPlanNode(model: LanguageModel, prompt: string): Promise<DispatchPlan> {
  const result = await generateObject({
    model,
    schema: DispatchPlanSchema,
    prompt,
  });
  return result.object;
}

function buildPlannerEnvelope(
  state: PlannerSubgraphState,
  plan: DispatchPlan,
): FlattenedEnvelope {
  return {
    operation_id: state.operation_id,
    ticket_id: plan.ticket_id,
    agent: "l3sf-planner",
    status: "succeeded",
    proposed_state: null,
    current_state_observed: plan.current_state_observed,
    reason: plan.summary,
    output_artifacts: [],
    evidence_refs: [],
    warnings: [],
    errors: [],
    created_at: new Date().toISOString(),
    triage_analysis: null,
    refine_analysis: null,
    refine_approval: null,
    implement_analysis: null,
    review_analysis: null,
    verification_analysis: null,
    merge_analysis: null,
    ci_analysis: null,
  };
}