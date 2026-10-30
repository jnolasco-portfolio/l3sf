import { match } from "ts-pattern";

import type {
  CiAnalysis,
  Envelope,
  EnvelopeFrame,
  HumanGateApproval,
  ImplementAnalysis,
  MergeAnalysis,
  RefineAnalysis,
  ReviewAnalysis,
  TriageAnalysis,
  VerificationAnalysis,
} from "./schemas.ts";

export type FlattenedEnvelope = EnvelopeFrame & {
  triage_analysis: TriageAnalysis | null;
  refine_analysis: RefineAnalysis | null;
  refine_approval: HumanGateApproval | null;
  implement_analysis: ImplementAnalysis | null;
  review_analysis: ReviewAnalysis | null;
  verification_analysis: VerificationAnalysis | null;
  merge_analysis: MergeAnalysis | null;
  ci_analysis: CiAnalysis | null;
};

// Re-export for tests that consume `flattenEnvelope` output.
export type { FeedbackBlock } from "./schemas.ts";

export function flattenEnvelope(envelope: Envelope): FlattenedEnvelope {
  return {
    operation_id: envelope.operation_id,
    ticket_id: envelope.ticket_id,
    agent: envelope.agent,
    status: envelope.status,
    proposed_state: envelope.proposed_state,
    current_state_observed: envelope.current_state_observed,
    reason: envelope.reason,
    output_artifacts: envelope.output_artifacts,
    evidence_refs: envelope.evidence_refs,
    warnings: envelope.warnings,
    errors: envelope.errors,
    created_at: envelope.created_at,
    // Optional feedback block (ADR-0023 G5). Flattened through when present
    // so audit-log consumers see it. No role populates it today — see the
    // schema's note on the field.
    feedback: envelope.feedback,
    ...analysisBlockForKind(envelope),
  };
}

// Routes the envelope's per-role analysis block into the flat `FlattenedEnvelope`
// slots. Each envelope variant carries exactly one block; everything else is
// `null`. Kept as a single helper so adding a new envelope variant lands in one
// match arm instead of a scattered `kind === ... ? ... : null` per field.
function analysisBlockForKind(
  envelope: Envelope,
): Pick<
  FlattenedEnvelope,
  | "triage_analysis"
  | "refine_analysis"
  | "refine_approval"
  | "implement_analysis"
  | "review_analysis"
  | "verification_analysis"
  | "merge_analysis"
  | "ci_analysis"
> {
  return match(envelope)
    .with({ kind: "triage" }, (e) => ({
      triage_analysis: e.triage_analysis,
      refine_analysis: null,
      refine_approval: null,
      implement_analysis: null,
      review_analysis: null,
      verification_analysis: null,
      merge_analysis: null,
      ci_analysis: null,
    }))
    .with({ kind: "refine" }, (e) => ({
      triage_analysis: null,
      refine_analysis: e.refine_analysis,
      refine_approval: null,
      implement_analysis: null,
      review_analysis: null,
      verification_analysis: null,
      merge_analysis: null,
      ci_analysis: null,
    }))
    .with({ kind: "implement" }, (e) => ({
      triage_analysis: null,
      refine_analysis: null,
      refine_approval: null,
      implement_analysis: e.implement_analysis,
      review_analysis: null,
      verification_analysis: null,
      merge_analysis: null,
      ci_analysis: null,
    }))
    .with({ kind: "ci" }, (e) => ({
      triage_analysis: null,
      refine_analysis: null,
      refine_approval: null,
      implement_analysis: null,
      review_analysis: null,
      verification_analysis: null,
      merge_analysis: null,
      ci_analysis: e.ci_analysis,
    }))
    .with({ kind: "review" }, (e) => ({
      triage_analysis: null,
      refine_analysis: null,
      refine_approval: null,
      implement_analysis: null,
      review_analysis: e.review_analysis,
      verification_analysis: null,
      merge_analysis: null,
      ci_analysis: null,
    }))
    .with({ kind: "verify" }, (e) => ({
      triage_analysis: null,
      refine_analysis: null,
      refine_approval: null,
      implement_analysis: null,
      review_analysis: null,
      verification_analysis: e.verification_analysis,
      merge_analysis: null,
      ci_analysis: null,
    }))
    .with({ kind: "merge" }, (e) => ({
      triage_analysis: null,
      refine_analysis: null,
      refine_approval: null,
      implement_analysis: null,
      review_analysis: null,
      verification_analysis: null,
      merge_analysis: e.merge_analysis,
      ci_analysis: null,
    }))
    .with({ kind: "human_gate" }, (e) => ({
      triage_analysis: null,
      refine_analysis: null,
      refine_approval: e.refine_approval,
      implement_analysis: null,
      review_analysis: null,
      verification_analysis: null,
      merge_analysis: null,
      ci_analysis: null,
    }))
    .exhaustive();
}