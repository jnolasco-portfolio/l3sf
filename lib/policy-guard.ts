import type { TransitionId } from "./state-machine.ts";
import {
  isCleanSelfAssessment,
  type RefineSelfAssessment,
  type SelfAssessmentCleanOptions,
} from "./refine-analysis.ts";
import type { TicketPolicy } from "./ticket-frontmatter.ts";

// Per-ticket automation policy guard (ADR-0025, ticket 03). The
// orchestrator calls `canAutoFire` when evaluating the two HumanApprover
// transitions (T08 and T26). The function returns true when the ticket's
// Policy: and the gate's other conditions are met; false otherwise.
//
// T08 (spec-awaiting-human -> ready-to-implement): auto-fires when
//   policy.auto_approve_spec is true AND the Refine self-assessment is
//   clean.
//
// T26 (awaiting-human-decision -> ready-to-merge): auto-fires when
//   policy.auto_merge is true AND verify passed.
//
// All other transitions: returns false. Only T08 and T26 are automatable
// via the per-ticket Policy: field. Refinements, blockers, and CI/Review/
// Verify transitions are not affected by this guard.
//
// Refusal semantics: a return value of `false` is a normal "no auto-fire"
// outcome, not an error. The orchestrator's transition-refusal path is
// reserved for malformed state (missing ticket, invalid transition id);
// those errors do not flow through this function.

export interface AutoFireContext {
  // The per-ticket policy. Null when the ticket has no Policy: block
  // (legacy ticket, or the verb has cleared the flags). The guard never
  // auto-fires when policy is null.
  policy: TicketPolicy | null;
  // The Refine self-assessment block from the most recent T06 output.
  // Null when the ticket predates the self-assessment feature, or when
  // the most recent Refine envelope did not carry one. T08 needs a
  // non-null clean self-assessment to auto-fire; T26 ignores this field.
  selfAssessment: RefineSelfAssessment | null;
  // Whether the verify step (T20) most recently passed. T26 needs
  // verifyPassed === true to auto-fire; T08 ignores this field.
  verifyPassed: boolean;
}

export function canAutoFire(
  transitionId: TransitionId,
  context: AutoFireContext,
  options: SelfAssessmentCleanOptions = {},
): boolean {
  if (context.policy === null) return false;

  if (transitionId === "T08") {
    if (!context.policy.auto_approve_spec) return false;
    if (context.selfAssessment === null) return false;
    return isCleanSelfAssessment(context.selfAssessment, options);
  }

  if (transitionId === "T26") {
    if (!context.policy.auto_merge) return false;
    return context.verifyPassed === true;
  }

  // Every other transition is unaffected by the per-ticket policy.
  return false;
}
