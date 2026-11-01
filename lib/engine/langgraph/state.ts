// Subgraph state schemas (spec US 5, US 39; ticket 02). LangGraph state
// annotations are *pure data shapes* — Zod schemas only, no LangGraph
// imports — so subgraphs are testable as plain functions and the Engine
// never imports LangGraph outside `lib/engine/langgraph/`.
//
// Since ADR-0030 the remaining subgraphs are the deterministic roles
// (`ci`, `merge`) plus the `planner` exerciser; the model-loop roles run on
// the opencode carrier and do not use these state types.
//
// `BaseSubgraphState` is the state every role subgraph shares: what the
// dispatch primitive passes in and what the emit node stamps onto the
// envelope. Per-role states `.extend()` it with their analysis payloads
// (e.g. the planner's `dispatch_plan`/`envelope`, see
// `subgraphs/planner.ts`).
//
// `FlattenedEnvelopeSchema` is the Zod twin of the typed `FlattenedEnvelope`
// (lib/engine/envelope_impl/transformers.ts) — the output contract every
// subgraph's emit node produces. Kept here as the schema so the LangGraph
// state channels are validated end-to-end.
import { z } from "zod";

import {
  CiAnalysisSchema,
  EnvelopeFrameSchema,
  HumanGateApprovalSchema,
  ImplementAnalysisSchema,
  MergeAnalysisSchema,
  RefineAnalysisSchema,
  ReviewAnalysisSchema,
  TriageAnalysisSchema,
  VerificationAnalysisSchema,
} from "../envelope_impl/schemas.ts";

export const BaseSubgraphStateSchema = z.object({
  // The sub-agent role this subgraph runs as (planner, triage, ...).
  role: z.string().min(1),
  // The fully rendered worker prompt (role prompt + envelope instruction +
  // context block). The dispatch primitive renders it; subgraphs never do.
  prompt: z.string().min(1),
  // Working directory of the invocation (the ticket repo root for workflow
  // roles). Rooted here so tools stay inside the ticket's repo.
  cwd: z.string().min(1),
  // Per-invocation unique id, stamped onto the emitted envelope's frame.
  operation_id: z.string().min(1),
});

export type BaseSubgraphState = z.infer<typeof BaseSubgraphStateSchema>;

// Zod mirror of `FlattenedEnvelope` (the emit-node output). Every role
// subgraph ends in an emit node that fills this envelope slot.
export const FlattenedEnvelopeSchema = EnvelopeFrameSchema.extend({
  triage_analysis: TriageAnalysisSchema.nullable(),
  refine_analysis: RefineAnalysisSchema.nullable(),
  refine_approval: HumanGateApprovalSchema.nullable(),
  implement_analysis: ImplementAnalysisSchema.nullable(),
  review_analysis: ReviewAnalysisSchema.nullable(),
  verification_analysis: VerificationAnalysisSchema.nullable(),
  merge_analysis: MergeAnalysisSchema.nullable(),
  ci_analysis: CiAnalysisSchema.nullable(),
});

export type FlattenedEnvelopeState = z.infer<typeof FlattenedEnvelopeSchema>;