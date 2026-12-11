import { test } from "node:test";
import assert from "node:assert/strict";

import {
  TRANSITION_POLICY,
  decideTransition,
  type DecideInputs,
} from "../lib/orchestrator-decide.ts";
import {
  AGENT_RESULT_STATUSES,
  type FlattenedEnvelope,
  type OutputArtifact,
} from "../lib/engine/envelope.ts";
import type { ParsedTicket } from "../lib/ticket-file.ts";
import {
  SPEC_ELEMENTS,
  buildRefineAnalysis,
  type RefineAnalysis,
  type RefineApproval,
} from "../lib/refine-analysis.ts";
import {
  buildCiAnalysis,
  type CiFailureClassification,
  type CiStepResult,
} from "../lib/ci-classification.ts";
import { buildImplementAnalysis } from "../lib/implement-analysis.ts";

function makeCiStep(overrides: Partial<CiStepResult> = {}): CiStepResult {
  return {
    name: "test",
    command: "npm run test",
    kind: "test",
    ok: true,
    exit_code: 0,
    stdout: "",
    stderr: "",
    duration_ms: 5,
    ...overrides,
  };
}

function makeCiAnalysisPassed(): ReturnType<typeof buildCiAnalysis> {
  return buildCiAnalysis({
    result: "passed",
    failure_classification: null,
    reason: "all 4 CI steps passed",
    steps: [makeCiStep(), makeCiStep({ name: "typecheck", kind: "static-analysis" })],
  });
}

function makeCiAnalysisFailed(
  classification: CiFailureClassification,
  reason = `step 'test' failed; classified ${classification}`,
): ReturnType<typeof buildCiAnalysis> {
  return buildCiAnalysis({
    result: "failed",
    failure_classification: classification,
    reason,
    steps: [
      makeCiStep({
        ok: false,
        exit_code: 1,
        stderr: "boom",
        ...(classification === "test" ? {} : { kind: classification }),
      }),
    ],
  });
}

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
    filePath: ".scratch/l3sf-v0/issues/03-x.md",
    status: "needs-triage",
    preamble: "",
    body: "# Title\n\nAn incoming user request is dispatched to the Triage Sub-agent.\n",
    auditEvents: [],
    evidenceSha: null,
    evidenceRecordedAt: null,
    ...overrides,
  };
}

function makeAgentResult(
  overrides: Partial<FlattenedEnvelope> = {},
): FlattenedEnvelope {
  return {
    operation_id: "op-001",
    ticket_id: ".scratch/l3sf-v0/issues/03-x.md",
    agent: "l3sf-triage",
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
    implement_analysis: null,
    review_analysis: null,
    verification_analysis: null,
    merge_analysis: null,
    ci_analysis: null,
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
  } as OutputArtifact;
}

function inputs(overrides: Partial<DecideInputs> = {}): DecideInputs {
  return {
    ticket: makeTicket(),
    agentResult: makeAgentResult(),
    actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
    timestamp: "2025-01-01T00:00:00Z",
    generateEventId: nextEventId,
    ...overrides,
  };
}

function makeRefineAnalysis(
  overrides: Partial<RefineAnalysis> = {},
): RefineAnalysis {
  return buildRefineAnalysis({
    spec_path: ".scratch/l3sf-v0/spec.md",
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
  label?: string,
): asserts d is Extract<ReturnType<typeof decideTransition>, { kind: "transition" }> {
  assert.equal(d.kind, "transition", label ?? "expected a transition decision");
}

function assertRejectionKind(
  d: ReturnType<typeof decideTransition>,
): asserts d is Extract<ReturnType<typeof decideTransition>, { kind: "rejection" }> {
  assert.equal(d.kind, "rejection");
}

function assertRetryWithCorrectiveKind(
  d: ReturnType<typeof decideTransition>,
): asserts d is Extract<
  ReturnType<typeof decideTransition>,
  { kind: "retry_with_corrective" }
> {
  assert.equal(d.kind, "retry_with_corrective");
}

test("decideTransition: legal transition T01 (needs-triage -> needs-info) is accepted", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "needs-info",
        current_state_observed: "needs-triage",
        triage_analysis: {
          classification: { work_type: "feature", urgency: "medium", impact: "medium", dependencies: [], risks: [] },
          duplicate_analysis: { is_duplicate: false, candidate_ticket_ids: [], similarity_reason: "missing context", recommended_action: "continue_investigation" },
          body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
        },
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
      agentResult: makeAgentResult({
        proposed_state: "ready-to-spec",
        triage_analysis: {
          classification: { work_type: "feature", urgency: "medium", impact: "medium", dependencies: [], risks: [] },
          duplicate_analysis: { is_duplicate: false, candidate_ticket_ids: [], similarity_reason: "valid request", recommended_action: "continue_investigation" },
          body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
        },
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T02");
});

// F2 (triage-hallucination fix): a hallucinated body_quote is recoverable.
// Instead of a terminal rejection, the decision layer returns
// `retry_with_corrective` so the dispatch verb can re-invoke the Triage
// Sub-agent once with a corrective prompt that points it at read_file.
test("decideTransition: T02 with a body_quote that does not match the body emits retry_with_corrective (F2)", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({
        body: "# Title\n\nAn incoming user request is dispatched to the Triage Sub-agent.\n",
      }),
      agentResult: makeAgentResult({
        proposed_state: "ready-to-spec",
        triage_analysis: {
          classification: { work_type: "feature", urgency: "medium", impact: "medium", dependencies: [], risks: [] },
          duplicate_analysis: { is_duplicate: false, candidate_ticket_ids: [], similarity_reason: "valid request", recommended_action: "continue_investigation" },
          body_quote:
            "An invented sentence that has nothing to do with the actual ticket body content. " +
            "It must not appear anywhere in the real ticket body to trigger the guard.",
        },
      }),
    }),
  );
  assertRetryWithCorrectiveKind(d);
  assert.equal(d.retryBudget, 1, "retry budget must be bounded to 1");
  assert.match(
    d.correctivePrompt,
    /verbatim/,
    "corrective prompt must restate the verbatim-quote rule",
  );
  assert.match(
    d.correctivePrompt,
    /BEGIN TICKET CONTENT/,
    "corrective prompt must inline the body content so the model can quote without a tool call",
  );
  assert.match(
    d.correctivePrompt,
    /An incoming user request is dispatched to the Triage Sub-agent/,
    "corrective prompt must carry the actual body content verbatim",
  );
  assert.match(
    d.correctivePrompt,
    /END TICKET CONTENT/,
    "corrective prompt must delimit the inline body block",
  );
  assert.equal(d.auditEvent.event_type, "rejection");
});

test("decideTransition: T01 with a hallucinated body_quote also emits retry_with_corrective (F2)", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "needs-info",
        triage_analysis: {
          classification: { work_type: "feature", urgency: "medium", impact: "medium", dependencies: [], risks: [] },
          duplicate_analysis: { is_duplicate: false, candidate_ticket_ids: [], similarity_reason: "missing context", recommended_action: "continue_investigation" },
          body_quote: "Some made-up prose that is not in the body whatsoever.",
        },
      }),
    }),
  );
  assertRetryWithCorrectiveKind(d);
});

test("decideTransition: T02 with a too-short body_quote is still a terminal rejection (not recoverable)", () => {
  // Shape failures (missing/short body_quote) cannot be corrected by
  // re-prompting — they are static contract violations, not model
  // misbehavior. The decision remains `rejection`.
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "ready-to-spec",
        triage_analysis: {
          classification: { work_type: "feature", urgency: "medium", impact: "medium", dependencies: [], risks: [] },
          duplicate_analysis: { is_duplicate: false, candidate_ticket_ids: [], similarity_reason: "valid", recommended_action: "continue_investigation" },
          body_quote: "too short",
        },
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /min 16 chars/);
});

// Regression (qa-e2e-2026-10-15-r3): the canonical ticket layout puts the
// payload in `preamble`, ABOVE the `Status:` line, and leaves `body` empty
// when there is no post-`Status:` content. The guard read `ticket.body`
// alone, so a canonical ticket could never satisfy the verbatim-quote
// requirement — T01/T02/T03 were structurally unreachable and the
// corrective round inlined an empty body. The quote must be matched
// against the ticket's narrative content (preamble + body).
test("decideTransition: a body_quote drawn from the preamble is accepted (canonical layout)", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({
        preamble:
          "# 12: Make it better\n\n**What to build:** Make it better.\n",
        body: "",
      }),
      agentResult: makeAgentResult({
        proposed_state: "needs-info",
        triage_analysis: {
          classification: { work_type: "feature", urgency: "medium", impact: "medium", dependencies: [], risks: [] },
          duplicate_analysis: { is_duplicate: false, candidate_ticket_ids: [], similarity_reason: "missing context", recommended_action: "continue_investigation" },
          body_quote: "**What to build:** Make it better.",
        },
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T01");
  assert.equal(d.toState, "needs-info");
});

test("decideTransition: a hallucinated quote on a canonical ticket still routes to retry_with_corrective with the preamble inlined", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({
        preamble:
          "# 12: Make it better\n\n**What to build:** Make it better.\n",
        body: "",
      }),
      agentResult: makeAgentResult({
        proposed_state: "needs-info",
        triage_analysis: {
          classification: { work_type: "feature", urgency: "medium", impact: "medium", dependencies: [], risks: [] },
          duplicate_analysis: { is_duplicate: false, candidate_ticket_ids: [], similarity_reason: "missing context", recommended_action: "continue_investigation" },
          body_quote: "An invented sentence that appears nowhere in the ticket.",
        },
      }),
    }),
  );
  assertRetryWithCorrectiveKind(d);
  assert.match(
    d.correctivePrompt,
    /\*\*What to build:\*\* Make it better\./,
    "the corrective prompt must inline the preamble payload, not an empty body",
  );
});

test("decideTransition: T02 with unresolved evidence refs is accepted because T02 does not require evidence", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "ready-to-spec",
        evidence_refs: [
          { artifact_id: "e2e-identity-01" },
          { artifact_id: "spec-2-stale" },
        ],
        output_artifacts: [],
        triage_analysis: {
          classification: { work_type: "feature", urgency: "medium", impact: "medium", dependencies: [], risks: [] },
          duplicate_analysis: { is_duplicate: false, candidate_ticket_ids: [], similarity_reason: "valid request", recommended_action: "continue_investigation" },
          body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
        },
      }),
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
        reason: "Not in current scope.",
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
  assert.match(d.reason, /not a legal current-scope transition/);
  assert.equal(d.auditEvent.event_type, "rejection");
  assert.equal(d.auditEvent.from_state, "needs-triage");
  assert.equal(d.auditEvent.to_state, "needs-triage");
});

test("decideTransition: blocked transition T04 (needs-triage -> blocked) is accepted in current scope", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "needs-triage" }),
      agentResult: makeAgentResult({
        proposed_state: "blocked",
        current_state_observed: "needs-triage",
      }),
    }),
  );
  // T04 requires evidence but we're not providing it - should be rejected for missing evidence
  assertRejectionKind(d);
  assert.match(d.reason, /requires evidence/);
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

test("decideTransition: null proposed_state emits retry_with_corrective (Bug 01)", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({ proposed_state: null }),
    }),
  );
  assertRetryWithCorrectiveKind(d);
  assert.match(d.auditEvent.reason ?? "", /proposed_state is null or empty/);
  assert.equal(d.retryBudget, 1);
  assert.ok(
    d.correctivePrompt.includes("T01") && d.correctivePrompt.includes("T02") && d.correctivePrompt.includes("T03"),
    "corrective prompt should name the three legal Triage next states",
  );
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
        agent: "l3sf-refine",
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
        ci_analysis: makeCiAnalysisPassed(),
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

test("decideTransition: evidence citing the artifact uri (not its id) resolves", () => {
  resetCounter();
  const artifact = makeArtifact({
    artifact_id: "artifact-spec-inline",
    type: "specification",
    uri: "file:///tmp/capstone-todo/.scratch/todo-app/spec.md",
  });
  const uri = artifact.uri!;
  const suffixes = [
    uri, // exact uri
    "/tmp/capstone-todo/.scratch/todo-app/spec.md",
    "tmp/capstone-todo/.scratch/todo-app/spec.md",
    ".scratch/todo-app/spec.md",
    "file:///tmp/capstone-todo/.scratch/todo-app/spec.md",
  ];
  for (const suffix of suffixes) {
    const d = decideTransition(
      inputs({
        ticket: makeTicket({ status: "ready-to-spec" }),
        agentResult: makeAgentResult({
          proposed_state: "spec-awaiting-human",
          current_state_observed: "ready-to-spec",
          evidence_refs: [{ artifact_id: suffix }],
          output_artifacts: [artifact],
        }),
      }),
    );
    const trippedStale =
      d.kind === "rejection" && /stale evidence/.test(d.reason);
    assert.equal(
      trippedStale,
      false,
      `uri spelling '${suffix}' must NOT trip stale evidence; got: ${d.kind === "rejection" ? d.reason : "transition"}`,
    );
  }
});

test("decideTransition: an unrelated uri spelling still fails stale-evidence", () => {
  resetCounter();
  const artifact = makeArtifact({
    artifact_id: "spec-1",
    type: "specification",
    uri: "file:///tmp/capstone-todo/.scratch/todo-app/spec.md",
  });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-spec" }),
      agentResult: makeAgentResult({
        proposed_state: "spec-awaiting-human",
        current_state_observed: "ready-to-spec",
        evidence_refs: [{ artifact_id: "/tmp/elsewhere/spec.md" }],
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
        ci_analysis: makeCiAnalysisFailed("test"),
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
      agentResult: makeAgentResult({
        proposed_state: "needs-info",
        triage_analysis: {
          classification: { work_type: "feature", urgency: "medium", impact: "medium", dependencies: [], risks: [] },
          duplicate_analysis: { is_duplicate: false, candidate_ticket_ids: [], similarity_reason: "missing context", recommended_action: "continue_investigation" },
          body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
        },
      }),
    }),
  );
  assertTransitionKind(d);
  const e = d.auditEvent;
  assert.equal(e.event_type, "transition");
  assert.equal(e.transition_id, "T01");
  assert.equal(e.from_state, "needs-triage");
  assert.equal(e.to_state, "needs-info");
  assert.equal(e.actor_type, "orchestrator");
  assert.equal(e.actor_id, "l3sf-orchestrator");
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
  overrides: Partial<NonNullable<FlattenedEnvelope["triage_analysis"]>> = {},
): NonNullable<FlattenedEnvelope["triage_analysis"]> {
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
      candidate_ticket_ids: [".scratch/l3sf-v0/issues/03-other.md"],
      similarity_reason: "near-identical request",
      recommended_action: "close_as_duplicate",
    },
    body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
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
        agent: "l3sf-refine",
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
        agent: "l3sf-refine",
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
        agent: "l3sf-refine",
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
        agent: "l3sf-refine",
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

// QA 2026-10-16 bug 06: a Refine envelope that refuses on off-engine grounds
// (`skill_run` "not exposed by the current harness", an "off-engine" caller,
// an empty tool surface) is a false positive when the engine is the caller.
// The guard routes it through the bounded corrective retry instead of applying
// a terminal T07 that parks the ticket at `needs-info`.
test("decideTransition: Refine T07 citing the off-engine contract is retried, not applied", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-spec" }),
      agentResult: makeAgentResult({
        agent: "l3sf-refine",
        proposed_state: "needs-info",
        current_state_observed: "ready-to-spec",
        reason:
          "cannot produce a spec: skill_run is not exposed by the current harness (off-engine)",
      }),
    }),
  );
  assertRetryWithCorrectiveKind(d);
  assert.equal(d.retryBudget, 1);
  assert.match(d.correctivePrompt, /skill_run/);
  assert.match(d.auditEvent.reason, /off-engine/);
});

test("decideTransition: Refine T07 citing an empty tool surface is retried", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-spec" }),
      agentResult: makeAgentResult({
        agent: "l3sf-refine",
        proposed_state: "needs-info",
        current_state_observed: "ready-to-spec",
        reason:
          "the finalize turn shipped an empty tool surface, so I cannot call skill_run",
      }),
    }),
  );
  assertRetryWithCorrectiveKind(d);
  assert.equal(d.retryBudget, 1);
});

test("decideTransition: genuine Refine T07 (thin ticket) is still accepted", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-spec" }),
      agentResult: makeAgentResult({
        agent: "l3sf-refine",
        proposed_state: "needs-info",
        current_state_observed: "ready-to-spec",
        reason:
          "the ticket body is thin: no source pointer and no acceptance criteria to refine",
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T07");
  assert.equal(d.toState, "needs-info");
});

test("decideTransition: off-engine wording from a non-Refine role does not trigger the guard", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-implement" }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        proposed_state: "needs-info",
        current_state_observed: "ready-to-implement",
        reason: "the engine tool surface was not exposed by the current harness",
      }),
    }),
  );
  // The guard is scoped to Refine (the only role that emits this family); an
  // Implement envelope proposing needs-info takes the ordinary path (here a
  // rejection from the Implement gate, never the off-engine corrective retry).
  assert.notEqual(d.kind, "retry_with_corrective");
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

test("decideTransition: T26 (ship) without refine_approval is rejected", () => {
  resetCounter();
  const approval = makeArtifact({ artifact_id: "approval-1", type: "approval" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "awaiting-human-decision" }),
      agentResult: makeAgentResult({
        agent: "human-approver",
        proposed_state: "ready-to-merge",
        current_state_observed: "awaiting-human-decision",
        evidence_refs: [{ artifact_id: "approval-1" }],
        output_artifacts: [approval],
        refine_approval: null,
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /populated agent_result\.refine_approval/);
});

test("decideTransition: T26 (ship) with refine_approval.decision=iterate is rejected", () => {
  resetCounter();
  const approval = makeArtifact({ artifact_id: "approval-1", type: "approval" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "awaiting-human-decision" }),
      agentResult: makeAgentResult({
        agent: "human-approver",
        proposed_state: "ready-to-merge",
        current_state_observed: "awaiting-human-decision",
        evidence_refs: [{ artifact_id: "approval-1" }],
        output_artifacts: [approval],
        refine_approval: makeRefineApproval({
          decision: "iterate",
          rationale: "one more implementation round, not a ship",
        }),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /refine_approval\.decision to be one of \[ship\]/);
});

test("decideTransition: T24 (iterate) with refine_approval.decision=ship is rejected", () => {
  resetCounter();
  const approval = makeArtifact({ artifact_id: "approval-1", type: "approval" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "awaiting-human-decision" }),
      agentResult: makeAgentResult({
        agent: "human-approver",
        proposed_state: "ready-to-implement",
        current_state_observed: "awaiting-human-decision",
        evidence_refs: [{ artifact_id: "approval-1" }],
        output_artifacts: [approval],
        refine_approval: makeRefineApproval({
          decision: "ship",
          rationale: "ship it on the next pass",
        }),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(
    d.reason,
    /refine_approval\.decision to be one of \[iterate, roll_back, request_changes, free_form_decision\]/,
  );
});

test("decideTransition: T24 (iterate) with refine_approval.decision=iterate is accepted", () => {
  resetCounter();
  const approval = makeArtifact({ artifact_id: "approval-1", type: "approval" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "awaiting-human-decision" }),
      agentResult: makeAgentResult({
        agent: "human-approver",
        proposed_state: "ready-to-implement",
        current_state_observed: "awaiting-human-decision",
        evidence_refs: [{ artifact_id: "approval-1" }],
        output_artifacts: [approval],
        refine_approval: makeRefineApproval({
          decision: "iterate",
          rationale: "revise the implementation against the review feedback",
        }),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T24");
  assert.equal(d.toState, "ready-to-implement");
});

test("decideTransition: T11 (commit) is accepted with a populated implement_analysis and commit artifact", () => {
  resetCounter();
  const commitArtifact = makeArtifact({ artifact_id: "commit-1", type: "commit" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-implement" }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        proposed_state: "ready-for-ci",
        current_state_observed: "ready-to-implement",
        evidence_refs: [{ artifact_id: "commit-1" }],
        output_artifacts: [commitArtifact],
        implement_analysis: buildImplementAnalysis({
          commit_sha: "abc1234",
          spec_version: "1.0.0",
          acceptance_criteria_version: "1.1.0",
          files_changed: ["src/a.ts"],
          tests_added: ["tests/a.test.ts"],
        }),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T11");
  assert.equal(d.toState, "ready-for-ci");
});

test("decideTransition: T11's audit event records the commit SHA, spec, and acceptance-criteria versions", () => {
  resetCounter();
  const commitArtifact = makeArtifact({ artifact_id: "commit-1", type: "commit" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-implement" }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        proposed_state: "ready-for-ci",
        current_state_observed: "ready-to-implement",
        reason: "implemented AC-001",
        evidence_refs: [{ artifact_id: "commit-1" }],
        output_artifacts: [commitArtifact],
        implement_analysis: buildImplementAnalysis({
          commit_sha: "abc1234",
          spec_version: "1.0.0",
          acceptance_criteria_version: "1.1.0",
        }),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.match(d.auditEvent.reason, /commit: abc1234/);
  assert.match(d.auditEvent.reason, /spec 1\.0\.0/);
  assert.match(d.auditEvent.reason, /acceptance criteria 1\.1\.0/);
});

test("decideTransition: T11 without implement_analysis is rejected", () => {
  resetCounter();
  const commitArtifact = makeArtifact({ artifact_id: "commit-1", type: "commit" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-implement" }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        proposed_state: "ready-for-ci",
        current_state_observed: "ready-to-implement",
        evidence_refs: [{ artifact_id: "commit-1" }],
        output_artifacts: [commitArtifact],
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /implement_analysis/);
});

test("decideTransition: T11 rejects an implement_analysis that reports a scope change", () => {
  resetCounter();
  const commitArtifact = makeArtifact({ artifact_id: "commit-1", type: "commit" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-implement" }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        proposed_state: "ready-for-ci",
        current_state_observed: "ready-to-implement",
        evidence_refs: [{ artifact_id: "commit-1" }],
        output_artifacts: [commitArtifact],
        implement_analysis: buildImplementAnalysis({
          commit_sha: "abc1234",
          spec_version: "1.0.0",
          acceptance_criteria_version: "1.1.0",
          scope_change: true,
          scope_change_reason: "diverged from spec",
        }),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /scope_change/);
});

test("decideTransition: T11 rejects a missing commit SHA (CI must target a real commit)", () => {
  resetCounter();
  const commitArtifact = makeArtifact({ artifact_id: "commit-1", type: "commit" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-implement" }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        proposed_state: "ready-for-ci",
        current_state_observed: "ready-to-implement",
        evidence_refs: [{ artifact_id: "commit-1" }],
        output_artifacts: [commitArtifact],
        implement_analysis: buildImplementAnalysis({
          commit_sha: null,
          spec_version: "1.0.0",
          acceptance_criteria_version: "1.1.0",
        }),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /commit_sha/);
});

test("decideTransition: T12 (scope change) is accepted with a human-decision envelope", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-implement" }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        current_state_observed: "ready-to-implement",
        reason: "AC-002 needs a new persistence layer outside the approved scope",
        implement_analysis: buildImplementAnalysis({
          commit_sha: null,
          spec_version: "1.0.0",
          acceptance_criteria_version: "1.1.0",
          scope_change: true,
          scope_change_reason: "AC-002 needs a new persistence layer outside the approved scope",
        }),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T12");
  assert.equal(d.toState, "awaiting-human-decision");
});

test("decideTransition: T12's audit event records the scope-change rationale", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-implement" }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        current_state_observed: "ready-to-implement",
        reason: "stopped",
        implement_analysis: buildImplementAnalysis({
          commit_sha: null,
          spec_version: "1.0.0",
          acceptance_criteria_version: "1.1.0",
          scope_change: true,
          scope_change_reason: "spec requires PostgreSQL, not SQLite",
        }),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.match(d.auditEvent.reason, /scope_change: spec requires PostgreSQL/);
});

test("decideTransition: T12 rejects an envelope that claims a commit was made", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-implement" }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        current_state_observed: "ready-to-implement",
        implement_analysis: buildImplementAnalysis({
          commit_sha: "abc1234",
          spec_version: "1.0.0",
          acceptance_criteria_version: "1.1.0",
          scope_change: true,
          scope_change_reason: "diverged from spec",
        }),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /commit_sha to be null/);
});

test("decideTransition: T12 rejects a missing scope_change_reason", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-implement" }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        current_state_observed: "ready-to-implement",
        implement_analysis: buildImplementAnalysis({
          commit_sha: null,
          spec_version: "1.0.0",
          acceptance_criteria_version: "1.1.0",
          scope_change: true,
          scope_change_reason: "",
        }),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /scope_change_reason/);
});

test("decideTransition: T12 rejects an envelope whose status is not human_decision_required", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-implement" }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        proposed_state: "awaiting-human-decision",
        current_state_observed: "ready-to-implement",
        implement_analysis: buildImplementAnalysis({
          commit_sha: null,
          spec_version: "1.0.0",
          acceptance_criteria_version: "1.1.0",
          scope_change: true,
          scope_change_reason: "needs a human decision",
        }),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /human_decision_required/);
});

test("decideTransition: T13 rejects a failed CI result even with the right artifact types", () => {
  resetCounter();
  const report = makeArtifact({ artifact_id: "report-1", type: "test-report" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-for-ci" }),
      agentResult: makeAgentResult({
        proposed_state: "ready-for-review",
        current_state_observed: "ready-for-ci",
        evidence_refs: [{ artifact_id: "report-1" }],
        output_artifacts: [report],
        ci_analysis: makeCiAnalysisFailed("test"),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /result.*passed/);
});

test("decideTransition: T14 requires a retryable classification (implementation/test/static-analysis)", () => {
  resetCounter();
  const report = makeArtifact({ artifact_id: "report-1", type: "test-report" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-for-ci" }),
      agentResult: makeAgentResult({
        status: "failed",
        proposed_state: "ready-to-implement",
        current_state_observed: "ready-for-ci",
        evidence_refs: [{ artifact_id: "report-1" }],
        output_artifacts: [report],
        ci_analysis: makeCiAnalysisFailed("infrastructure"),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /classification/);
});

test("decideTransition: T16 (security/compliance failure) is accepted and routes to awaiting-human-decision", () => {
  resetCounter();
  const report = makeArtifact({ artifact_id: "report-1", type: "test-report" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-for-ci" }),
      agentResult: makeAgentResult({
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        current_state_observed: "ready-for-ci",
        evidence_refs: [{ artifact_id: "report-1" }],
        output_artifacts: [report],
        ci_analysis: makeCiAnalysisFailed("security/compliance"),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T16");
  assert.equal(d.toState, "awaiting-human-decision");
});

test("decideTransition: T16's audit event records the CI failure classification", () => {
  resetCounter();
  const report = makeArtifact({ artifact_id: "report-1", type: "test-report" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-for-ci" }),
      agentResult: makeAgentResult({
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        current_state_observed: "ready-for-ci",
        reason: "ci flagged it",
        evidence_refs: [{ artifact_id: "report-1" }],
        output_artifacts: [report],
        ci_analysis: makeCiAnalysisFailed("security/compliance"),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.match(d.auditEvent.reason, /ci_failure: security\/compliance/);
});

test("decideTransition: T16 rejects a retryable classification (must be wired as T14, not T16)", () => {
  resetCounter();
  const report = makeArtifact({ artifact_id: "report-1", type: "test-report" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-for-ci" }),
      agentResult: makeAgentResult({
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        current_state_observed: "ready-for-ci",
        evidence_refs: [{ artifact_id: "report-1" }],
        output_artifacts: [report],
        ci_analysis: makeCiAnalysisFailed("test"),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /cannot carry classification/);
});

test("decideTransition: T14 with no ci_analysis is rejected", () => {
  resetCounter();
  const report = makeArtifact({ artifact_id: "report-1", type: "test-report" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-for-ci" }),
      agentResult: makeAgentResult({
        status: "failed",
        proposed_state: "ready-to-implement",
        current_state_observed: "ready-for-ci",
        evidence_refs: [{ artifact_id: "report-1" }],
        output_artifacts: [report],
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /ci_analysis/);
});
// --- decide(envelope) — the envelope-shaped seam for ticket 03+ ---

import {
  decide,
  type DecideEnvelopeInputs,
} from "../lib/orchestrator-decide.ts";
import type { Envelope } from "../lib/engine/envelope.ts";

function makeTriageEnvelope(
  overrides: Partial<Extract<Envelope, { kind: "triage" }>> = {},
): Extract<Envelope, { kind: "triage" }> {
  return {
    operation_id: "op-decide",
    ticket_id: ".scratch/test/issues/01.md",
    agent: "l3sf-triage",
    status: "succeeded",
    proposed_state: "ready-to-spec",
    current_state_observed: "needs-triage",
    reason: "valid request",
    output_artifacts: [],
    evidence_refs: [],
    warnings: [],
    errors: [],
    created_at: "2025-01-01T00:00:00Z",
    kind: "triage",
    triage_analysis: {
      classification: {
        work_type: "feature",
        urgency: "medium",
        impact: "medium",
        dependencies: [],
        risks: [],
      },
      duplicate_analysis: {
        is_duplicate: false,
        candidate_ticket_ids: [],
        similarity_reason: "no similar tickets",
        recommended_action: "continue_investigation",
      },
      body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
    },
    ...overrides,
  };
}

function decideInputs(
  overrides: Partial<DecideEnvelopeInputs> = {},
): DecideEnvelopeInputs {
  return {
    envelope: makeTriageEnvelope(),
    ticket: makeTicket(),
    actor: { actorType: "agent", actorId: "l3sf-triage" },
    timestamp: "2025-01-01T00:00:00Z",
    generateEventId: nextEventId,
    ...overrides,
  };
}

test("decide: returns the same Decision kind as decideTransition for a legal T02 triage envelope", () => {
  resetCounter();
  const decision = decide(decideInputs());
  assertTransitionKind(decision);
  assert.equal(decision.transitionId, "T02");
  assert.equal(decision.fromState, "needs-triage");
  assert.equal(decision.toState, "ready-to-spec");
});

test("decide: returns a rejection with the same reason as decideTransition for an illegal proposal", () => {
  resetCounter();
  const decision = decide(
    decideInputs({
      envelope: makeTriageEnvelope({
        proposed_state: "done",
        reason: "attempting to skip ahead",
      }),
    }),
  );
  assertRejectionKind(decision);
  assert.match(decision.reason, /not a legal current-scope transition/);
});

// ADR-0025: T08 and T26 auto-fire when the ticket's Policy: is set and the
// gate's other conditions are met. The auto-fire path bypasses the human
// approval requirement; the audit event is annotated with the policy kind.

test("decideTransition: T08 auto-fires when policy.auto_approve_spec is on and self-assessment is clean", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({
        status: "spec-awaiting-human",
        policy: { auto_merge: false, auto_approve_spec: true },
      }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        proposed_state: "ready-to-implement",
        current_state_observed: "spec-awaiting-human",
        // No refine_approval — the auto-fire path does not need one.
        refine_approval: null,
        refine_analysis: buildRefineAnalysis({
          spec_path: ".scratch/auto-policy/spec.md",
          spec_version: "1.0.0",
          acceptance_criteria_version: "1.0.0",
          elements: [...SPEC_ELEMENTS],
          self_assessment: {
            scope: "in_scope",
            ac_coverage: "complete",
            adr_refs: ["ADR-0025"],
            glossary_terms: ["TicketState"],
            risks: [],
            risk_count: 0,
          },
        }),
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T08");
  assert.match(d.auditEvent.reason, /auto-fired/);
  assert.match(d.auditEvent.reason, /auto_approve_spec/);
  assert.equal(d.auditEvent.actor_id, "engine.policy-guard");
});

test("decideTransition: T08 does NOT auto-fire when self-assessment is dirty", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({
        status: "spec-awaiting-human",
        policy: { auto_merge: false, auto_approve_spec: true },
      }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        proposed_state: "ready-to-implement",
        current_state_observed: "spec-awaiting-human",
        refine_approval: null,
        refine_analysis: buildRefineAnalysis({
          spec_path: ".scratch/auto-policy/spec.md",
          spec_version: "1.0.0",
          acceptance_criteria_version: "1.0.0",
          elements: [...SPEC_ELEMENTS],
          self_assessment: {
            scope: "out_of_scope",
            ac_coverage: "complete",
            adr_refs: ["ADR-0025"],
            glossary_terms: [],
            risks: [],
            risk_count: 0,
          },
        }),
      }),
    }),
  );
  // canAutoFire returns false (dirty self-assessment), so the path falls
  // through to today's evidence / approval checks. The first rejection
  // is the empty-evidence check at step 5.
  assertRejectionKind(d);
  assert.match(d.reason, /requires evidence/);
});

test("decideTransition: T26 auto-fires when policy.auto_merge is on and verify passed", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({
        status: "awaiting-human-decision",
        policy: { auto_merge: true, auto_approve_spec: false },
      }),
      agentResult: makeAgentResult({
        agent: "l3sf-merge",
        proposed_state: "ready-to-merge",
        current_state_observed: "awaiting-human-decision",
        // No refine_approval — the auto-fire path does not need one.
        refine_approval: null,
        verification_analysis: {
          commit_sha: "0123456789abcdef0123456789abcdef01234567",
          acceptance_criteria_results: [],
          commands_run: ["npm test"],
          environment: {
            operating_system: "linux",
            runtime_versions: { node: "20" },
            dependency_lock_hash: null,
          },
          result: "passed",
        },
      }),
    }),
  );
  assertTransitionKind(d);
  assert.equal(d.transitionId, "T26");
  assert.match(d.auditEvent.reason, /auto-fired/);
  assert.match(d.auditEvent.reason, /auto_merge/);
  assert.equal(d.auditEvent.actor_id, "engine.policy-guard");
});

test("decideTransition: T08 with policy=null preserves today's approval requirement", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({
        status: "spec-awaiting-human",
        policy: null,
      }),
      agentResult: makeAgentResult({
        agent: "human-approver",
        proposed_state: "ready-to-implement",
        current_state_observed: "spec-awaiting-human",
        refine_approval: null,
      }),
    }),
  );
  // Legacy ticket (no Policy:): the auto-fire path is skipped, today's
  // gate checks apply. The first rejection is the empty-evidence check.
  assertRejectionKind(d);
  assert.match(d.reason, /requires evidence/);
});

// --- the incomplete dispatch (ticket `implementation-ground-truth/02`) ---
//
// T12 carries two shapes: a divergence from the approved scope, and a
// dispatch that could not finish. Both are a human's decision, and the
// audit line says which one this is.

test("decideTransition: T12 accepts an incomplete dispatch", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-implement" }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        current_state_observed: "ready-to-implement",
        implement_analysis: buildImplementAnalysis({
          commit_sha: null,
          spec_version: "1.0.0",
          acceptance_criteria_version: "1.1.0",
          scope_change: false,
          scope_change_reason: null,
          incomplete_reason: "tool-loop budget exhausted at 40 steps; no commit landed",
        }),
      }),
    }),
  );
  assert.notStrictEqual(d.kind, "rejection", JSON.stringify(d));
});

test("decideTransition: an incomplete dispatch is audited as incomplete, not as a scope change", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-implement" }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        current_state_observed: "ready-to-implement",
        implement_analysis: buildImplementAnalysis({
          commit_sha: null,
          spec_version: "1.0.0",
          acceptance_criteria_version: "1.1.0",
          scope_change: false,
          scope_change_reason: null,
          incomplete_reason: "tool-loop budget exhausted at 40 steps; no commit landed",
        }),
      }),
    }),
  );
  assert.notStrictEqual(d.kind, "rejection", JSON.stringify(d));
  if (d.kind === "transition") {
    assert.match(d.auditEvent.reason, /\[incomplete: tool-loop budget exhausted/);
    assert.doesNotMatch(d.auditEvent.reason, /\[scope_change:/);
  }
});

test("decideTransition: T12 rejects an envelope that is neither a divergence nor incomplete", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-implement" }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        current_state_observed: "ready-to-implement",
        implement_analysis: buildImplementAnalysis({
          commit_sha: null,
          spec_version: "1.0.0",
          acceptance_criteria_version: "1.1.0",
          scope_change: false,
          scope_change_reason: null,
          incomplete_reason: null,
        }),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /scope_change|incomplete_reason/);
});

test("decideTransition: T11 rejects an incomplete dispatch", () => {
  resetCounter();
  const commitArtifact = makeArtifact({ artifact_id: "commit-1", type: "commit" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-implement" }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        status: "succeeded",
        proposed_state: "ready-for-ci",
        current_state_observed: "ready-to-implement",
        evidence_refs: [{ artifact_id: "commit-1" }],
        output_artifacts: [commitArtifact],
        implement_analysis: buildImplementAnalysis({
          commit_sha: null,
          spec_version: "1.0.0",
          acceptance_criteria_version: "1.1.0",
          scope_change: false,
          scope_change_reason: null,
          incomplete_reason: "tool-loop budget exhausted",
        }),
      }),
    }),
  );
  assertRejectionKind(d);
  assert.match(d.reason, /commit_sha/);
});

// --- the model that produced the dispatch (ticket
// `implementation-ground-truth/03`) ---------------------------------------
//
// A sweep report has to name the route it ran against. The audit trail is
// where that record belongs: it is per dispatch, it is already written, and
// it is the record a reader consults.

test("decideTransition: the audit event names the model that produced the dispatch", () => {
  resetCounter();
  const commitArtifact = makeArtifact({ artifact_id: "commit-1", type: "commit" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-implement" }),
      model: "Ornith-1.5-35B-A3B-GGUF-Q4_K_M",
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        proposed_state: "ready-for-ci",
        current_state_observed: "ready-to-implement",
        evidence_refs: [{ artifact_id: "commit-1" }],
        output_artifacts: [commitArtifact],
        implement_analysis: buildImplementAnalysis({
          commit_sha: "abc1234",
          spec_version: "1.0.0",
          acceptance_criteria_version: "1.1.0",
        }),
      }),
    }),
  );
  assert.notStrictEqual(d.kind, "rejection", JSON.stringify(d));
  if (d.kind === "transition") {
    assert.equal(d.auditEvent.model, "Ornith-1.5-35B-A3B-GGUF-Q4_K_M");
  }
});

test("decideTransition: an event with no model records no model", () => {
  resetCounter();
  const commitArtifact = makeArtifact({ artifact_id: "commit-1", type: "commit" });
  const d = decideTransition(
    inputs({
      ticket: makeTicket({ status: "ready-to-implement" }),
      agentResult: makeAgentResult({
        agent: "l3sf-implement",
        proposed_state: "ready-for-ci",
        current_state_observed: "ready-to-implement",
        evidence_refs: [{ artifact_id: "commit-1" }],
        output_artifacts: [commitArtifact],
        implement_analysis: buildImplementAnalysis({
          commit_sha: "abc1234",
          spec_version: "1.0.0",
          acceptance_criteria_version: "1.1.0",
        }),
      }),
    }),
  );
  assert.notStrictEqual(d.kind, "rejection", JSON.stringify(d));
  if (d.kind === "transition") {
    assert.equal(d.auditEvent.model, undefined);
  }
});
