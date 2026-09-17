import type { AgentResult, ArtifactType, OutputArtifact } from "./agent-result.ts";
import {
  type ActorType,
  type AuditEvent,
} from "./audit-log.ts";
import type { ParsedTicket, TicketDraft } from "./ticket-file.ts";
import {
  isTicketState,
  findLegalTransition,
  type TransitionDefinition,
  type TransitionId,
} from "./state-machine.ts";

export interface TransitionPolicy {
  requiresEvidence: boolean;
  evidenceArtifactTypes: ReadonlyArray<ArtifactType>;
  requiresHumanApproval: boolean;
}

export const TRANSITION_POLICY: Record<TransitionId, TransitionPolicy> = {
  T01: { requiresEvidence: false, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T02: { requiresEvidence: false, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T03: { requiresEvidence: false, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T04: { requiresEvidence: true, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T05: { requiresEvidence: false, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T06: { requiresEvidence: true, evidenceArtifactTypes: ["specification"], requiresHumanApproval: false },
  T07: { requiresEvidence: false, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T08: { requiresEvidence: true, evidenceArtifactTypes: ["approval"], requiresHumanApproval: true },
  T09: { requiresEvidence: false, evidenceArtifactTypes: [], requiresHumanApproval: true },
  T10: { requiresEvidence: false, evidenceArtifactTypes: [], requiresHumanApproval: true },
  T11: { requiresEvidence: true, evidenceArtifactTypes: ["commit"], requiresHumanApproval: false },
  T12: { requiresEvidence: false, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T13: { requiresEvidence: true, evidenceArtifactTypes: ["test-report", "build-log"], requiresHumanApproval: false },
  T14: { requiresEvidence: true, evidenceArtifactTypes: ["test-report", "build-log"], requiresHumanApproval: false },
  T15: { requiresEvidence: true, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T16: { requiresEvidence: true, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T17: { requiresEvidence: true, evidenceArtifactTypes: ["review"], requiresHumanApproval: false },
  T18: { requiresEvidence: true, evidenceArtifactTypes: ["review"], requiresHumanApproval: false },
  T19: { requiresEvidence: true, evidenceArtifactTypes: ["review"], requiresHumanApproval: false },
  T20: { requiresEvidence: true, evidenceArtifactTypes: ["verification"], requiresHumanApproval: false },
  T21: { requiresEvidence: true, evidenceArtifactTypes: ["verification"], requiresHumanApproval: false },
  T22: { requiresEvidence: true, evidenceArtifactTypes: [], requiresHumanApproval: false },
  T23: { requiresEvidence: true, evidenceArtifactTypes: ["verification"], requiresHumanApproval: false },
  T24: { requiresEvidence: true, evidenceArtifactTypes: ["approval"], requiresHumanApproval: true },
  T25: { requiresEvidence: true, evidenceArtifactTypes: ["approval"], requiresHumanApproval: true },
  T26: { requiresEvidence: true, evidenceArtifactTypes: ["approval"], requiresHumanApproval: true },
  T27: { requiresEvidence: true, evidenceArtifactTypes: ["approval"], requiresHumanApproval: true },
  T28: { requiresEvidence: true, evidenceArtifactTypes: ["merge-record"], requiresHumanApproval: false },
  T29: { requiresEvidence: true, evidenceArtifactTypes: ["merge-record"], requiresHumanApproval: false },
  T30: { requiresEvidence: true, evidenceArtifactTypes: [], requiresHumanApproval: false },
};

export interface DecisionActor {
  actorType: ActorType;
  actorId: string;
}

export interface DecideInputs {
  ticket: ParsedTicket;
  agentResult: AgentResult;
  actor: DecisionActor;
  timestamp: string;
  generateEventId: () => string;
}

export type Decision =
  | {
      kind: "transition";
      transitionId: TransitionId;
      fromState: string;
      toState: string;
      newDraft: TicketDraft;
      auditEvent: AuditEvent;
    }
  | {
      kind: "rejection";
      reason: string;
      auditEvent: AuditEvent;
    };

interface RejectionContext {
  ticket: ParsedTicket;
  agentResult: AgentResult;
  actor: DecisionActor;
  timestamp: string;
  generateEventId: () => string;
}

function buildRejectionEvent(
  ctx: RejectionContext,
  reason: string,
): AuditEvent {
  return {
    event_id: ctx.generateEventId(),
    ticket_id: ctx.ticket.filePath,
    event_type: "rejection",
    transition_id: "",
    from_state: ctx.ticket.status,
    to_state: ctx.ticket.status,
    actor_type: ctx.actor.actorType,
    actor_id: ctx.actor.actorId,
    operation_id: ctx.agentResult.operation_id,
    reason,
    evidence_refs: ctx.agentResult.evidence_refs,
    timestamp: ctx.timestamp,
  };
}

function buildTransitionEvent(
  ctx: RejectionContext,
  transition: TransitionDefinition,
): AuditEvent {
  return {
    event_id: ctx.generateEventId(),
    ticket_id: ctx.ticket.filePath,
    event_type: "transition",
    transition_id: transition.id,
    from_state: transition.from,
    to_state: transition.to,
    actor_type: ctx.actor.actorType,
    actor_id: ctx.actor.actorId,
    operation_id: ctx.agentResult.operation_id,
    reason: ctx.agentResult.reason,
    evidence_refs: ctx.agentResult.evidence_refs,
    timestamp: ctx.timestamp,
  };
}

function artifactTypeMatches(
  artifacts: ReadonlyArray<OutputArtifact>,
  types: ReadonlyArray<ArtifactType>,
): boolean {
  if (types.length === 0) return true;
  return artifacts.some((a) => (types as readonly string[]).includes(a.type));
}

function allEvidenceResolved(
  evidenceRefs: ReadonlyArray<{ artifact_id: string }>,
  artifacts: ReadonlyArray<OutputArtifact>,
): boolean {
  const produced = new Set(artifacts.map((a) => a.artifact_id));
  return evidenceRefs.every((ref) => produced.has(ref.artifact_id));
}

function hasHumanApprovalArtifact(
  artifacts: ReadonlyArray<OutputArtifact>,
): boolean {
  return artifacts.some(
    (a) =>
      a.type === "approval" &&
      // For Phase 1, any approval is accepted; Phase 2 will check actor identity.
      true,
  );
}

export function decideTransition(inputs: DecideInputs): Decision {
  const ctx: RejectionContext = {
    ticket: inputs.ticket,
    agentResult: inputs.agentResult,
    actor: inputs.actor,
    timestamp: inputs.timestamp,
    generateEventId: inputs.generateEventId,
  };

  // Step 1: load the current canonical ticket state.
  //   Already loaded by the caller into `ctx.ticket.status`; no I/O here.

  // Step 2: load the proposed transition and transition ID.
  //   The Orchestrator derives the transition ID from
  //   `(current_state, proposed_state)` via the canonical state machine.
  const proposed = inputs.agentResult.proposed_state;
  if (proposed === null) {
    const reason = "agent_result.proposed_state is null: no transition proposed";
    return {
      kind: "rejection",
      reason,
      auditEvent: buildRejectionEvent(ctx, reason),
    };
  }
  if (!isTicketState(proposed)) {
    const reason = `agent_result.proposed_state '${proposed}' is not a valid ticket state`;
    return {
      kind: "rejection",
      reason,
      auditEvent: buildRejectionEvent(ctx, reason),
    };
  }

  // Step 3: confirm the transition's `From State` matches the current state.
  if (inputs.agentResult.current_state_observed !== inputs.ticket.status) {
    const reason =
      `stale observation: ticket is in state '${inputs.ticket.status}' ` +
      `but agent_result.current_state_observed is '${inputs.agentResult.current_state_observed}'`;
    return {
      kind: "rejection",
      reason,
      auditEvent: buildRejectionEvent(ctx, reason),
    };
  }

  // Step 4: validate all transition guards.
  //   The state-machine lookup is the canonical guard check: the transition's
  //   `from` must equal the current state and its `to` must equal `proposed`.
  //   Phase 1 only includes main-path transitions (T01–T29 except T04/T15/T22/T30).
  const transition = findLegalTransition(inputs.ticket.status, proposed, true);
  if (transition === null) {
    const reason =
      `transition '${inputs.ticket.status}' -> '${proposed}' is not a legal Phase 1 transition`;
    return {
      kind: "rejection",
      reason,
      auditEvent: buildRejectionEvent(ctx, reason),
    };
  }

  // Step 5: validate required artifacts and evidence.
  const policy = TRANSITION_POLICY[transition.id];
  if (policy.requiresEvidence) {
    if (inputs.agentResult.evidence_refs.length === 0) {
      const reason =
        `transition ${transition.id} requires evidence but agent_result.evidence_refs is empty`;
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    if (
      policy.evidenceArtifactTypes.length > 0 &&
      !artifactTypeMatches(
        inputs.agentResult.output_artifacts,
        policy.evidenceArtifactTypes,
      )
    ) {
      const reason =
        `transition ${transition.id} requires an output artifact of type ` +
        `[${policy.evidenceArtifactTypes.join(", ")}] but none was produced`;
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
  }

  // Step 6: confirm approvals apply to the current spec/criteria/commit.
  //   Phase 1 checks that every evidence_ref resolves to an artifact in the
  //   same agent_result.output_artifacts. Phase 2 will additionally check
  //   versioning (spec ID #21: T08/T26 reference exact versions).
  if (
    inputs.agentResult.evidence_refs.length > 0 &&
    !allEvidenceResolved(
      inputs.agentResult.evidence_refs,
      inputs.agentResult.output_artifacts,
    )
  ) {
    const reason =
      `transition ${transition.id} references stale evidence: ` +
      `some evidence_refs do not resolve to artifacts produced in this agent_result`;
    return {
      kind: "rejection",
      reason,
      auditEvent: buildRejectionEvent(ctx, reason),
    };
  }

  // Step 7: confirm no unresolved blocking findings.
  //   Phase 1 proxy: if agent_result.status === 'failed', the transition must
  //   target one of the failure-return states (ready-to-implement, needs-info).
  //   Phase 2 will inspect the agent's review_finding records directly.
  if (
    inputs.agentResult.status === "failed" &&
    transition.to !== "ready-to-implement" &&
    transition.to !== "needs-info"
  ) {
    const reason =
      `agent_result.status is 'failed' but transition ${transition.id} ` +
      `would advance to '${transition.to}'; failing agents must not advance`;
    return {
      kind: "rejection",
      reason,
      auditEvent: buildRejectionEvent(ctx, reason),
    };
  }

  // Step 8: confirm no required human decision is missing.
  //   Phase 1 accepts any `approval` artifact; Phase 2 will verify the
  //   approval artifact's actor_type is `human` and the approval references
  //   the exact spec version and commit SHA.
  if (
    policy.requiresHumanApproval &&
    !hasHumanApprovalArtifact(inputs.agentResult.output_artifacts)
  ) {
    const reason =
      `transition ${transition.id} requires an explicit human approval artifact ` +
      `but none was present in output_artifacts`;
    return {
      kind: "rejection",
      reason,
      auditEvent: buildRejectionEvent(ctx, reason),
    };
  }

  // Step 9: confirm the transition does not bypass a workflow gate.
  //   The state-machine lookup in step 4 already enforces this; any attempt
  //   to skip a required state lands here as the rejection above.

  // Step 9b: T03 (Triage closes a ticket as a duplicate) must record the
  //   related ticket AND a rationale (spec ID #22: "may not close a ticket
  //   as a duplicate without recording the related ticket and rationale").
  //   T03 is emitted only by the Triage Sub-agent, which always fills
  //   `triage_analysis`; an empty block means the envelope skipped Triage's
  //   structured output and must not close the ticket.
  if (transition.id === "T03") {
    const dup = inputs.agentResult.triage_analysis?.duplicate_analysis;
    if (dup === undefined) {
      const reason =
        "transition T03 requires a populated agent_result.triage_analysis " +
        "(Triage closes tickets via its structured block); refusing to close " +
        "as wontfix without recording the analysis";
      return {
        kind: "rejection",
        reason,
        auditEvent: buildRejectionEvent(ctx, reason),
      };
    }
    if (dup.is_duplicate === true) {
      if (dup.candidate_ticket_ids.length === 0) {
        const reason =
          "transition T03 requires a duplicate_analysis.candidate_ticket_ids entry " +
          "when duplicate_analysis.is_duplicate is true; refusing to close as a " +
          "duplicate without recording the related ticket";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
      if (inputs.agentResult.reason.trim().length === 0) {
        const reason =
          "transition T03 requires a non-empty reason when closing as a duplicate " +
          "so the rationale is recorded in ## Audit";
        return {
          kind: "rejection",
          reason,
          auditEvent: buildRejectionEvent(ctx, reason),
        };
      }
    }
  }

  // Step 10: append the transition to the audit log.
  // Step 11: update the canonical state.
  const auditEvent = buildTransitionEvent(ctx, transition);
  const newDraft: TicketDraft = {
    status: transition.to,
    body: inputs.ticket.body,
    auditEvents: [...inputs.ticket.auditEvents, auditEvent],
  };

  // Step 12: emit the updated state and transition evidence.
  return {
    kind: "transition",
    transitionId: transition.id,
    fromState: transition.from,
    toState: transition.to,
    newDraft,
    auditEvent,
  };
}