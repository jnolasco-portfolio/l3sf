import { test } from "node:test";
import assert from "node:assert/strict";

import {
  TRANSITION_POLICY,
  decideTransition,
  type DecideInputs,
} from "../lib/orchestrator-decide.ts";
import {
  AGENT_RESULT_STATUSES,
  type AgentResult,
  type OutputArtifact,
} from "../lib/agent-result.ts";
import type { ParsedTicket } from "../lib/ticket-file.ts";
import {
  SPEC_ELEMENTS,
  buildRefineAnalysis,
  type RefineAnalysis,
  type RefineApproval,
} from "../lib/refine-analysis.ts";

let eventCounter = 0;

function nextEventId(): string {
  eventCounter += 1;
  return `evt-${eventCounter.toString().padStart(3, "0")}`;
}

function resetCounter(): void {
  eventCounter = 0;
}

function makeTicket(overrides: Partial<ParsedTicket> = {}): ParsedTicket {
  return {
    filePath: ".scratch/dsf-v0/issues/03-x.md",
    status: "needs-triage",
    body: "# Title\n\nBody.\n",
    auditEvents: [],
    ...overrides,
  };
}

function makeAgentResult(
  overrides: Partial<AgentResult> = {},
): AgentResult {
  return {
    operation_id: "op-001",
    ticket_id: ".scratch/dsf-v0/issues/03-x.md",
    agent: "dsf-triage",
    status: "succeeded",
    proposed_state: null,
    current_state_observed: "needs-triage",
    reason: "stub reason",
    output_artifacts: [],
    evidence_refs: [],
    warnings: [],
    errors: [],
    created_at: "2025-01-01T00:00:00Z",
    triage_analysis: null,
    refine_analysis: null,
    refine_approval: null,
    ...overrides,
  };
}

function makeArtifact(overrides: Partial<OutputArtifact> = {}): OutputArtifact {
  return {
    artifact_id: "art-1",
    type: "specification",
    uri: "file://spec.md",
    content_sha256: "abc",
    created_at: "2025-01-01T00:00:00Z",
    ...overrides,
  };
}

function inputs(overrides: Partial<DecideInputs> = {}): DecideInputs {
  return {
    ticket: makeTicket(),
    agentResult: makeAgentResult(),
    actor: { actorType: "orchestrator", actorId: "dsf-orchestrator" },
    timestamp: "2025-01-01T00:00:00Z",
    generateEventId: nextEventId,
    ...overrides,
  };
}

function makeRefineAnalysis(
  overrides: Partial<RefineAnalysis> = {},
): RefineAnalysis {
  return buildRefineAnalysis({
    spec_path: ".scratch/dsf-v0/spec.md",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    ...overrides,
  });
}

function makeRefineApproval(
  overrides: Partial<RefineApproval> = {},
): RefineApproval {
  return {
    decision: "approve_refinement",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    rationale: "spec 1.0.0 / ac 1.0.0 approved",
    ...overrides,
  };
}

function assertTransitionKind(
  d: ReturnType<typeof decideTransition>,
): asserts d is Extract<ReturnType<typeof decideTransition>, { kind: "transition" }> {
  assert.equal(d.kind, "transition");
}

function assertRejectionKind(
  d: ReturnType<typeof decideTransition>,
): asserts d is Extract<ReturnType<typeof decideTransition>, { kind: "rejection" }> {
  assert.equal(d.kind, "rejection");
}

test("decideTransition: legal transition T01 (needs-triage -> needs-info) is accepted", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "needs-info",
        current_state_observed: "needs-triage",
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T01");
  assert.equal(d.fromState, "needs-triage");
  assert.equal(d.toState, "needs-info");
  assert.equal(d.auditEvent.event_type, "transition");
  assert.equal(d.newDraft.status, "needs-info");
  assert.equal(d.newDraft.auditEvents.length, 1);
});

test("decideTransition: legal transition T02 (needs-triage -> ready-to-spec) is accepted", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({ proposed_state: "ready-to-spec" }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T02");
});

test("decideTransition: legal transition T05 (needs-info -> needs-triage) is accepted", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "needs-info" }),
      agentResult: makeAgentResult({
        proposed_state: "needs-triage",
        current_state_observed: "needs-info",
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T05");
});

test("decideTransition: legal transition T03 (needs-triage -> wontfix) is accepted", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "wontfix",
        reason: "Out of scope for Phase 1.",
        triage_analysis: duplicateTriageAnalysis({
          duplicate_analysis: {
            is_duplicate: false,
            candidate_ticket_ids: [],
            similarity_reason: "no similar tickets found",
            recommended_action: "continue_investigation",
          },
        }),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T03");
});

test("decideTransition: illegal transition (needs-triage -> done) is rejected", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({ proposed_state: "done" }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /not a legal Phase 1 transition/);
  assert.equal(d.auditEvent.event_type, "rejection");
  assert.equal(d.auditEvent.from_state, "needs-triage");
  assert.equal(d.auditEvent.to_state, "needs-triage");
});

test("decideTransition: blocked transition T04 (needs-triage -> blocked) is rejected in Phase 1", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({ proposed_state: "blocked" }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /not a legal Phase 1 transition/);
});

test("decideTransition: stale observation (current_state_observed != ticket.status) is rejected", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-spec" }),
      agentResult: makeAgentResult({
        proposed_state: "spec-awaiting-human",
        current_state_observed: "needs-triage",
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /stale observation/);
});

test("decideTransition: null proposed_state is rejected", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({ proposed_state: null }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /proposed_state is null/);
});

test("decideTransition: invalid proposed_state value is rejected", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({ proposed_state: "bogus" }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /not a valid ticket state/);
});

test("decideTransition: missing evidence is rejected for T06", () => {
  resetCounter();
  // T06 needs a specification artifact.
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-spec" }),
      agentResult: makeAgentResult({
        proposed_state: "spec-awaiting-human",
        current_state_observed: "ready-to-spec",
        evidence_refs: [],
        output_artifacts: [],
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /requires evidence/);
});

test("decideTransition: T06 with a specification artifact and refine_analysis is accepted", () => {
  resetCounter();
  const artifact = makeArtifact({
    artifact_id: "spec-1",
    type: "specification",
  });
  const refineAnalysis = makeRefineAnalysis();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-spec" }),
      agentResult: makeAgentResult({
        agent: "dsf-refine",
        proposed_state: "spec-awaiting-human",
        current_state_observed: "ready-to-spec",
        evidence_refs: [{ artifact_id: "spec-1" }],
        output_artifacts: [artifact],
        refine_analysis: refineAnalysis,
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T06");
});

test("decideTransition: T13 requires a test-report or build-log artifact", () => {
  resetCounter();
  const artifact = makeArtifact({
    artifact_id: "ci-1",
    type: "test-report",
  });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-for-ci" }),
      agentResult: makeAgentResult({
        proposed_state: "ready-for-review",
        current_state_observed: "ready-for-ci",
        evidence_refs: [{ artifact_id: "ci-1" }],
        output_artifacts: [artifact],
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T13");
});

test("decideTransition: T13 with only an irrelevant artifact type is rejected", () => {
  resetCounter();
  const artifact = makeArtifact({
    artifact_id: "spec-1",
    type: "specification",
  });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-for-ci" }),
      agentResult: makeAgentResult({
        proposed_state: "ready-for-review",
        current_state_observed: "ready-for-ci",
        evidence_refs: [{ artifact_id: "spec-1" }],
        output_artifacts: [artifact],
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /test-report|build-log/);
});

test("decideTransition: stale evidence (ref not produced in this invocation) is rejected", () => {
  resetCounter();
  const artifact = makeArtifact({ artifact_id: "spec-1", type: "specification" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-spec" }),
      agentResult: makeAgentResult({
        proposed_state: "spec-awaiting-human",
        current_state_observed: "ready-to-spec",
        evidence_refs: [
          { artifact_id: "spec-1" },
          { artifact_id: "spec-2-stale" },
        ],
        output_artifacts: [artifact],
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /stale evidence/);
});

test("decideTransition: T08 (refinement approval gate) requires an approval artifact", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "spec-awaiting-human" }),
      agentResult: makeAgentResult({
        proposed_state: "ready-to-implement",
        current_state_observed: "spec-awaiting-human",
        evidence_refs: [],
        output_artifacts: [],
      }),
    }),
  );
  assertRejectionKind(d);
  // Step 5 (missing evidence) fires before step 8 (missing human approval).
  assert.match(d.reason, /requires evidence|human approval/);
});

test("decideTransition: T08 with an approval artifact and refine_approval is accepted", () => {
  resetCounter();
  const artifact = makeArtifact({ artifact_id: "approval-1", type: "approval" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "spec-awaiting-human" }),
      agentResult: makeAgentResult({
        agent: "human-approver",
        proposed_state: "ready-to-implement",
        current_state_observed: "spec-awaiting-human",
        evidence_refs: [{ artifact_id: "approval-1" }],
        output_artifacts: [artifact],
        refine_approval: makeRefineApproval(),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T08");
});

test("decideTransition: T26 (merge approval gate) requires an approval artifact", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "awaiting-human-decision" }),
      agentResult: makeAgentResult({
        proposed_state: "ready-to-merge",
        current_state_observed: "awaiting-human-decision",
        evidence_refs: [{ artifact_id: "verify-1" }],
        output_artifacts: [makeArtifact({ artifact_id: "verify-1", type: "verification" })],
      }),
    }),
  );
  assertRejectionKind(d);
  // T26 requires both verification (passed) and a missing human approval;
  // step 5's artifact-type check rejects first because no `approval` artifact.
  assert.match(d.reason, /approval|human approval/);
});

test("decideTransition: agent_result.status='failed' prevents advance to non-implement states", () => {
  resetCounter();
  // T13 (CI passes) -> ready-for-review. An agent reporting 'failed' must not advance.
  const artifact = makeArtifact({ artifact_id: "ci-1", type: "test-report" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-for-ci" }),
      agentResult: makeAgentResult({
        status: "failed",
        proposed_state: "ready-for-review",
        current_state_observed: "ready-for-ci",
        evidence_refs: [{ artifact_id: "ci-1" }],
        output_artifacts: [artifact],
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /failing agents must not advance/);
});

test("decideTransition: agent_result.status='failed' is allowed when target is ready-to-implement (T14)", () => {
  resetCounter();
  const artifact = makeArtifact({ artifact_id: "ci-1", type: "test-report" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-for-ci" }),
      agentResult: makeAgentResult({
        status: "failed",
        proposed_state: "ready-to-implement",
        current_state_observed: "ready-for-ci",
        evidence_refs: [{ artifact_id: "ci-1" }],
        output_artifacts: [artifact],
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T14");
});

test("decideTransition: every accepted transition produces a transition audit event with the right schema", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({ proposed_state: "needs-info" }),
    }),
  );
  assertTransitionKind(d);
  const e = d.auditEvent;
  assert.equal(e.event_type, "transition");
  assert.equal(e.transition_id, "T01");
  assert.equal(e.from_state, "needs-triage");
  assert.equal(e.to_state, "needs-info");
  assert.equal(e.actor_type, "orchestrator");
  assert.equal(e.actor_id, "dsf-orchestrator");
  assert.equal(e.operation_id, "op-001");
  assert.match(e.event_id, /^evt-/);
});

test("decideTransition: every rejection produces a rejection audit event with stable Status", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({ proposed_state: "done" }),
    }),
  );
  assertRejectionKind(d);
  const e = d.auditEvent;
  assert.equal(e.event_type, "rejection");
  assert.equal(e.transition_id, "");
  assert.equal(e.from_state, "needs-triage");
  assert.equal(e.to_state, "needs-triage");
});

test("TRANSITION_POLICY: T08, T26 require human approval", () => {
  for (const id of ["T08", "T26"] as const) {
    assert.equal(TRANSITION_POLICY[id].requiresHumanApproval, true, `${id} should require human approval`);
  }
});

test("TRANSITION_POLICY: T01, T02, T05 do not require evidence", () => {
  for (const id of ["T01", "T02", "T05"] as const) {
    assert.equal(
      TRANSITION_POLICY[id].requiresEvidence,
      false,
      `${id} should not require evidence`,
    );
  }
});

test("TRANSITION_POLICY: every transition ID has a policy entry", () => {
  const expectedIds = [
    "T01","T02","T03","T04","T05","T06","T07","T08","T09","T10",
    "T11","T12","T13","T14","T15","T16","T17","T18","T19","T20",
    "T21","T22","T23","T24","T25","T26","T27","T28","T29","T30",
  ];
  for (const id of expectedIds) {
    assert.ok(TRANSITION_POLICY[id as keyof typeof TRANSITION_POLICY] !== undefined, `missing policy for ${id}`);
  }
});

// Sanity-check the agent_result statuses used by status-enum validation.
test("AGENT_RESULT_STATUSES exposes the five canonical statuses (decide procedure is consistent)", () => {
  assert.equal(AGENT_RESULT_STATUSES.length, 5);
});

// --- T03 (Triage -> wontfix) duplicate-rationale guard (spec ID #22) ---

function duplicateTriageAnalysis(
  overrides: Partial<NonNullable<AgentResult["triage_analysis"]>> = {},
): NonNullable<AgentResult["triage_analysis"]> {
  return {
    classification: {
      work_type: "feature",
      urgency: "medium",
      impact: "medium",
      dependencies: [],
      risks: [],
    },
    duplicate_analysis: {
      is_duplicate: true,
      candidate_ticket_ids: [".scratch/dsf-v0/issues/03-other.md"],
      similarity_reason: "near-identical request",
      recommended_action: "close_as_duplicate",
    },
    ...overrides,
  };
}

test("decideTransition: T03 with triage_analysis null is rejected (T03 requires Triage's structured block)", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "wontfix",
        triage_analysis: null,
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /triage_analysis/);
});

test("decideTransition: T03 with triage_analysis.is_duplicate=false is accepted", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "wontfix",
        triage_analysis: duplicateTriageAnalysis({
          duplicate_analysis: {
            is_duplicate: false,
            candidate_ticket_ids: [],
            similarity_reason: "no similar tickets found",
            recommended_action: "continue_investigation",
          },
        }),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T03");
});

test("decideTransition: T03 with is_duplicate='uncertain' is accepted (no candidate required)", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "wontfix",
        triage_analysis: duplicateTriageAnalysis({
          duplicate_analysis: {
            is_duplicate: "uncertain",
            candidate_ticket_ids: [],
            similarity_reason: "weak overlap",
            recommended_action: "continue_investigation",
          },
        }),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T03");
});

test("decideTransition: T03 with is_duplicate=true and a candidate_ticket_id is accepted", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "wontfix",
        reason: "Closing as duplicate of 03-other.md; same root cause.",
        triage_analysis: duplicateTriageAnalysis(),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T03");
  assert.equal(d.auditEvent.reason, "Closing as duplicate of 03-other.md; same root cause.");
});

test("decideTransition: T03 with is_duplicate=true but no candidate_ticket_ids is rejected", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "wontfix",
        reason: "Looks like a duplicate but I forgot to record which one.",
        triage_analysis: duplicateTriageAnalysis({
          duplicate_analysis: {
            is_duplicate: true,
            candidate_ticket_ids: [],
            similarity_reason: "near-identical",
            recommended_action: "close_as_duplicate",
          },
        }),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /candidate_ticket_ids/);
});

test("decideTransition: T03 with is_duplicate=true and empty reason is rejected", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "wontfix",
        reason: "   ",
        triage_analysis: duplicateTriageAnalysis(),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /rationale|reason/i);
});

test("decideTransition: T01 with is_duplicate=true and no candidates is still accepted (T01 is not T03)", () => {
  resetCounter();
  // T01 (needs-triage -> needs-info) does NOT require the duplicate guard.
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "needs-info",
        triage_analysis: duplicateTriageAnalysis({
          duplicate_analysis: {
            is_duplicate: true,
            candidate_ticket_ids: [],
            similarity_reason: "near-identical",
            recommended_action: "close_as_duplicate",
          },
        }),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T01");
});

test("decideTransition: T02 with is_duplicate=true and no candidates is still accepted (T02 is not T03)", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "ready-to-spec",
        triage_analysis: duplicateTriageAnalysis({
          duplicate_analysis: {
            is_duplicate: true,
            candidate_ticket_ids: [],
            similarity_reason: "near-identical",
            recommended_action: "close_as_duplicate",
          },
        }),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T02");
});

// --- Refine gate guards (step 9c / step 9d; spec ID #9, #21) ---

test("decideTransition: T06 without refine_analysis is rejected", () => {
  resetCounter();
  const artifact = makeArtifact({
    artifact_id: "spec-1",
    type: "specification",
  });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-spec" }),
      agentResult: makeAgentResult({
        agent: "dsf-refine",
        proposed_state: "spec-awaiting-human",
        current_state_observed: "ready-to-spec",
        evidence_refs: [{ artifact_id: "spec-1" }],
        output_artifacts: [artifact],
        refine_analysis: null,
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /refine_analysis/);
});

test("decideTransition: T06 with a partial template (missing element) is rejected", () => {
  resetCounter();
  const artifact = makeArtifact({
    artifact_id: "spec-1",
    type: "specification",
  });
  const incomplete = SPEC_ELEMENTS.filter((e) => e !== "rollback_considerations");
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-spec" }),
      agentResult: makeAgentResult({
        agent: "dsf-refine",
        proposed_state: "spec-awaiting-human",
        current_state_observed: "ready-to-spec",
        evidence_refs: [{ artifact_id: "spec-1" }],
        output_artifacts: [artifact],
        refine_analysis: makeRefineAnalysis({ elements: incomplete }),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /rollback_considerations/);
});

test("decideTransition: T06 with an empty spec_version is rejected", () => {
  resetCounter();
  const artifact = makeArtifact({
    artifact_id: "spec-1",
    type: "specification",
  });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-spec" }),
      agentResult: makeAgentResult({
        agent: "dsf-refine",
        proposed_state: "spec-awaiting-human",
        current_state_observed: "ready-to-spec",
        evidence_refs: [{ artifact_id: "spec-1" }],
        output_artifacts: [artifact],
        refine_analysis: makeRefineAnalysis({ spec_version: "   " }),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /spec_version/);
});

test("decideTransition: T06 with an empty acceptance_criteria_version is rejected", () => {
  resetCounter();
  const artifact = makeArtifact({
    artifact_id: "spec-1",
    type: "specification",
  });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-spec" }),
      agentResult: makeAgentResult({
        agent: "dsf-refine",
        proposed_state: "spec-awaiting-human",
        current_state_observed: "ready-to-spec",
        evidence_refs: [{ artifact_id: "spec-1" }],
        output_artifacts: [artifact],
        refine_analysis: makeRefineAnalysis({ acceptance_criteria_version: "" }),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /acceptance_criteria_version/);
});

test("decideTransition: T08 with an approval artifact but no refine_approval is rejected", () => {
  resetCounter();
  const artifact = makeArtifact({ artifact_id: "approval-1", type: "approval" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "spec-awaiting-human" }),
      agentResult: makeAgentResult({
        agent: "human-approver",
        proposed_state: "ready-to-implement",
        current_state_observed: "spec-awaiting-human",
        evidence_refs: [{ artifact_id: "approval-1" }],
        output_artifacts: [artifact],
        refine_approval: null,
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /refine_approval/);
});

test("decideTransition: T08 with refine_approval.decision=request_changes is rejected", () => {
  resetCounter();
  const artifact = makeArtifact({ artifact_id: "approval-1", type: "approval" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "spec-awaiting-human" }),
      agentResult: makeAgentResult({
        agent: "human-approver",
        proposed_state: "ready-to-implement",
        current_state_observed: "spec-awaiting-human",
        evidence_refs: [{ artifact_id: "approval-1" }],
        output_artifacts: [artifact],
        refine_approval: makeRefineApproval({ decision: "request_changes" }),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /approve_refinement/);
});

test("decideTransition: T08 with refine_approval missing the acceptance-criteria version is rejected", () => {
  resetCounter();
  const artifact = makeArtifact({ artifact_id: "approval-1", type: "approval" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "spec-awaiting-human" }),
      agentResult: makeAgentResult({
        agent: "human-approver",
        proposed_state: "ready-to-implement",
        current_state_observed: "spec-awaiting-human",
        evidence_refs: [{ artifact_id: "approval-1" }],
        output_artifacts: [artifact],
        refine_approval: makeRefineApproval({ acceptance_criteria_version: "" }),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /acceptance_criteria_version/);
});

test("decideTransition: T09 (request changes) with refine_approval.decision=request_changes is accepted", () => {
  resetCounter();
  const artifact = makeArtifact({ artifact_id: "decision-1", type: "approval" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "spec-awaiting-human" }),
      agentResult: makeAgentResult({
        agent: "human-approver",
        proposed_state: "ready-to-spec",
        current_state_observed: "spec-awaiting-human",
        evidence_refs: [{ artifact_id: "decision-1" }],
        output_artifacts: [artifact],
        refine_approval: makeRefineApproval({
          decision: "request_changes",
          rationale: "acceptance criteria need measurable thresholds",
        }),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T09");
  assert.equal(d.toState, "ready-to-spec");
});

test("decideTransition: T09 with refine_approval.decision=approve_refinement is rejected", () => {
  resetCounter();
  const artifact = makeArtifact({ artifact_id: "decision-1", type: "approval" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "spec-awaiting-human" }),
      agentResult: makeAgentResult({
        agent: "human-approver",
        proposed_state: "ready-to-spec",
        current_state_observed: "spec-awaiting-human",
        evidence_refs: [{ artifact_id: "decision-1" }],
        output_artifacts: [artifact],
        refine_approval: makeRefineApproval(),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /request_changes/);
});

test("decideTransition: T10 (reject refinement) with refine_approval.decision=reject is accepted", () => {
  resetCounter();
  const artifact = makeArtifact({ artifact_id: "decision-1", type: "approval" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "spec-awaiting-human" }),
      agentResult: makeAgentResult({
        agent: "human-approver",
        proposed_state: "wontfix",
        current_state_observed: "spec-awaiting-human",
        evidence_refs: [{ artifact_id: "decision-1" }],
        output_artifacts: [artifact],
        refine_approval: makeRefineApproval({
          decision: "reject",
          rationale: "not worth building; recorded rejection",
        }),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T10");
});

test("decideTransition: T08 is accepted only with the exact approve_refinement decision and versions", () => {
  resetCounter();
  const artifact = makeArtifact({ artifact_id: "approval-1", type: "approval" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "spec-awaiting-human" }),
      agentResult: makeAgentResult({
        agent: "human-approver",
        proposed_state: "ready-to-implement",
        current_state_observed: "spec-awaiting-human",
        evidence_refs: [{ artifact_id: "approval-1" }],
        output_artifacts: [artifact],
        refine_approval: makeRefineApproval({
          spec_version: "1.3.0",
          acceptance_criteria_version: "1.2.0",
        }),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T08");
  assert.equal(d.toState, "ready-to-implement");
});

test("decideTransition: T08's audit event records the exact spec/ac versions regardless of reason wording", () => {
  resetCounter();
  const artifact = makeArtifact({ artifact_id: "approval-1", type: "approval" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "spec-awaiting-human" }),
      agentResult: makeAgentResult({
        agent: "human-approver",
        proposed_state: "ready-to-implement",
        current_state_observed: "spec-awaiting-human",
        reason: "approved",
        evidence_refs: [{ artifact_id: "approval-1" }],
        output_artifacts: [artifact],
        refine_approval: makeRefineApproval({
          spec_version: "1.3.0",
          acceptance_criteria_version: "1.2.0",
        }),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.match(d.auditEvent.reason, /spec 1\.3\.0/);
  assert.match(d.auditEvent.reason, /acceptance criteria 1\.2\.0/);
  assert.match(d.auditEvent.reason, /approve_refinement/);
  assert.ok(d.auditEvent.reason.startsWith("approved"));
});