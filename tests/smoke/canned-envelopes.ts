// Canned `agent_result` envelopes for the end-to-end smoke test, built through
// the lib/ builders so they are schema-valid by construction. See
// tests/smoke/README.md.

import type { AgentResult } from "../../lib/agent-result.ts";
import {
  buildTriageAnalysis,
  type TriageAnalysis,
} from "../../lib/triage-analysis.ts";
import {
  SPEC_ELEMENTS,
  SPEC_SECTION_HEADINGS,
  buildRefineAnalysis,
  buildRefineApproval,
  type RefineAnalysis,
  type RefineApproval,
} from "../../lib/refine-analysis.ts";
import {
  buildImplementAnalysis,
  type ImplementAnalysis,
} from "../../lib/implement-analysis.ts";
import {
  buildCiAnalysis,
  type CiAnalysis,
  type CiStepResult,
} from "../../lib/ci-classification.ts";
import {
  buildReviewAnalysis,
  type ReviewAnalysis,
} from "../../lib/review-analysis.ts";
import {
  buildAcceptanceCriterionResult,
  buildVerificationAnalysis,
  buildVerificationEnvironment,
  type VerificationAnalysis,
} from "../../lib/verify-analysis.ts";
import {
  MERGE_GUARDS,
  buildMergeAnalysis,
  buildMergeGuardCheck,
  buildMergeRecord,
  type MergeAnalysis,
} from "../../lib/merge-analysis.ts";

// --- The single ticket this smoke run drives ---
export const TICKET_ID = ".scratch/dsf-v0/issues/01-hello-world.md";
export const TICKET_SLUG = "01-hello-world";
export const SPEC_PATH = ".scratch/dsf-v0/spec.md";

// --- The shared ground truth the whole chain must agree on ---
// The spec/ac versions the Refine Sub-agent claims and the human refinement
// gate approves; the implementation commit every later gate pins to.
export const SPEC_VERSION = "1.0.0";
export const AC_VERSION = "1.1.0";
export const IMPLEMENT_COMMIT = "abc1234";

// --- Artifact ids (stable, so the audit-trail reference checks resolve) ---
export const SPEC_ARTIFACT_ID = "artifact-spec-1";
export const REFINE_APPROVAL_ARTIFACT_ID = "artifact-approval-refine-1";
export const COMMIT_ARTIFACT_ID = "artifact-commit-1";
export const CI_REPORT_ARTIFACT_ID = "artifact-ci-test-report-1";
export const REVIEW_ARTIFACT_ID = "artifact-review-1";
export const VERIFY_ARTIFACT_ID = "artifact-verification-1";
export const MERGE_APPROVAL_ARTIFACT_ID = "artifact-approval-merge-1";
export const MERGE_RECORD_ARTIFACT_ID = "artifact-merge-record-1";

function artifact(id: string, type: AgentResult["output_artifacts"][number]["type"]) {
  return {
    artifact_id: id,
    type,
    uri: `file:///${id}`,
    content_sha256: "a".repeat(64),
    created_at: "2026-09-16T00:00:00Z",
  };
}

function baseEnvelope(overrides: Partial<AgentResult>): AgentResult {
  return {
    operation_id: "op-e2e-smoke",
    ticket_id: TICKET_ID,
    agent: "dsf-triage",
    status: "succeeded",
    proposed_state: null,
    current_state_observed: "needs-triage",
    reason: "canned smoke envelope",
    output_artifacts: [],
    evidence_refs: [],
    warnings: [],
    errors: [],
    created_at: "2026-09-16T00:00:00Z",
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

// --- Sub-agent 1: Triage (needs-triage -> ready-to-spec, T02) ---

export function triageEnvelope(createdAt: string): AgentResult {
  const triage_analysis: TriageAnalysis = buildTriageAnalysis({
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
      similarity_reason: "no existing ticket covers a greeting endpoint",
      recommended_action: "continue_investigation",
    },
  });
  return baseEnvelope({
    operation_id: "op-1-triage",
    agent: "dsf-triage",
    status: "succeeded",
    proposed_state: "ready-to-spec",
    current_state_observed: "needs-triage",
    reason: "request is valid, understood, and in scope",
    created_at: createdAt,
    triage_analysis,
  });
}

// --- Sub-agent 2: Refine (ready-to-spec -> spec-awaiting-human, T06) ---

export function refineEnvelope(createdAt: string): AgentResult {
  const refine_analysis: RefineAnalysis = buildRefineAnalysis({
    spec_path: SPEC_PATH,
    spec_version: SPEC_VERSION,
    acceptance_criteria_version: AC_VERSION,
    elements: [...SPEC_ELEMENTS],
  });
  return baseEnvelope({
    operation_id: "op-2-refine",
    agent: "dsf-refine",
    status: "succeeded",
    proposed_state: "spec-awaiting-human",
    current_state_observed: "ready-to-spec",
    reason: "specification written and covers every template element",
    created_at: createdAt,
    output_artifacts: [artifact(SPEC_ARTIFACT_ID, "specification")],
    evidence_refs: [{ artifact_id: SPEC_ARTIFACT_ID }],
    refine_analysis,
  });
}

// The spec file the Refine Sub-agent honestly wrote to disk. The Orchestrator
// reads the claimed file and runs `specMetadataMatches` (refine-spec.ts) before
// accepting a T06; the smoke test does the same inside the driver.
export function buildSpecFileContent(): string {
  const frontmatter =
    "---\n" +
    `spec_version: ${SPEC_VERSION}\n` +
    `acceptance_criteria_version: ${AC_VERSION}\n` +
    "---\n";
  const sections = Object.values(SPEC_SECTION_HEADINGS)
    .map((heading) => `## ${heading}\n\nStub section content.\n`)
    .join("\n");
  return `${frontmatter}\n${sections}`;
}

// --- Human gate 1: refinement approval (spec-awaiting-human -> ready-to-implement, T08) ---

export function refinementApprovalEnvelope(createdAt: string): AgentResult {
  const refine_approval: RefineApproval = buildRefineApproval({
    decision: "approve_refinement",
    spec_version: SPEC_VERSION,
    acceptance_criteria_version: AC_VERSION,
    rationale: "the spec is complete and testable; proceed to implementation",
  });
  return baseEnvelope({
    operation_id: "op-3-refinement-approval",
    agent: "human-approver",
    status: "succeeded",
    proposed_state: "ready-to-implement",
    current_state_observed: "spec-awaiting-human",
    reason: "human approves the refined specification",
    created_at: createdAt,
    output_artifacts: [artifact(REFINE_APPROVAL_ARTIFACT_ID, "approval")],
    evidence_refs: [{ artifact_id: REFINE_APPROVAL_ARTIFACT_ID }],
    refine_approval,
  });
}

// --- Sub-agent 3: Implement (ready-to-implement -> ready-for-ci, T11) ---

export function implementEnvelope(createdAt: string): AgentResult {
  const implement_analysis: ImplementAnalysis = buildImplementAnalysis({
    commit_sha: IMPLEMENT_COMMIT,
    spec_version: SPEC_VERSION,
    acceptance_criteria_version: AC_VERSION,
    files_changed: ["src/greeting.ts"],
    tests_added: ["tests/greeting.test.ts"],
    known_limitations: [],
    scope_change: false,
    scope_change_reason: null,
  });
  return baseEnvelope({
    operation_id: "op-4-implement",
    agent: "dsf-implement",
    status: "succeeded",
    proposed_state: "ready-for-ci",
    current_state_observed: "ready-to-implement",
    reason: "implementation committed test-first against the approved spec",
    created_at: createdAt,
    output_artifacts: [artifact(COMMIT_ARTIFACT_ID, "commit")],
    evidence_refs: [{ artifact_id: COMMIT_ARTIFACT_ID }],
    implement_analysis,
  });
}

// --- Inline CI (ready-for-ci -> ready-for-review, T13; ran by the Orchestrator) ---

export function ciPassEnvelope(createdAt: string): AgentResult {
  const step: CiStepResult = {
    name: "typecheck and tests",
    command: "npm run typecheck && npm test",
    kind: "static-analysis",
    ok: true,
    exit_code: 0,
    stdout: "all checks passed",
    stderr: "",
    duration_ms: 1250,
  };
  const ci_analysis: CiAnalysis = buildCiAnalysis({
    result: "passed",
    failure_classification: null,
    reason: "all 1 CI step(s) passed",
    steps: [step],
  });
  return baseEnvelope({
    operation_id: "op-5-ci",
    agent: "dsf-orchestrator",
    status: "succeeded",
    proposed_state: "ready-for-review",
    current_state_observed: "ready-for-ci",
    reason: "inline CI passed on the implementation commit",
    created_at: createdAt,
    output_artifacts: [artifact(CI_REPORT_ARTIFACT_ID, "test-report")],
    evidence_refs: [{ artifact_id: CI_REPORT_ARTIFACT_ID }],
    ci_analysis,
  });
}

// --- Sub-agent 4: Review (ready-for-review -> ready-for-verify, T18) ---

export function reviewEnvelope(createdAt: string): AgentResult {
  const review_analysis: ReviewAnalysis = buildReviewAnalysis({
    result: "approved",
    reviewed_commit_sha: IMPLEMENT_COMMIT,
    findings: [],
    reason: "all twelve review rubric dimensions satisfied with no blocking findings",
  });
  return baseEnvelope({
    operation_id: "op-6-review",
    agent: "dsf-review",
    status: "succeeded",
    proposed_state: "ready-for-verify",
    current_state_observed: "ready-for-review",
    reason: "review approved the implementation commit",
    created_at: createdAt,
    output_artifacts: [artifact(REVIEW_ARTIFACT_ID, "review")],
    evidence_refs: [{ artifact_id: REVIEW_ARTIFACT_ID }],
    review_analysis,
  });
}

// --- Sub-agent 5: Verify (ready-for-verify -> awaiting-human-decision, T20) ---

export function verifyEnvelope(createdAt: string): AgentResult {
  const acceptance_criteria_results = [
    buildAcceptanceCriterionResult({
      criterion_id: "AC-001",
      status: "passed",
      notes: "GET /greeting returns 200 with the greeting payload",
    }),
  ];
  const verification_analysis: VerificationAnalysis = buildVerificationAnalysis({
    commit_sha: IMPLEMENT_COMMIT,
    acceptance_criteria_results,
    commands_run: ["npm run build", "npm test"],
    environment: buildVerificationEnvironment({
      operating_system: "linux",
      runtime_versions: { node: "22.x" },
      dependency_lock_hash: "b".repeat(64),
    }),
    result: "passed",
  });
  return baseEnvelope({
    operation_id: "op-7-verify",
    agent: "dsf-verify",
    status: "succeeded",
    proposed_state: "awaiting-human-decision",
    current_state_observed: "ready-for-verify",
    reason: "all acceptance criteria passed at the implementation commit",
    created_at: createdAt,
    output_artifacts: [artifact(VERIFY_ARTIFACT_ID, "verification")],
    evidence_refs: [{ artifact_id: VERIFY_ARTIFACT_ID }],
    verification_analysis,
  });
}

// --- Human gate 2: merge approval (awaiting-human-decision -> ready-to-merge, T26) ---

export function mergeApprovalEnvelope(createdAt: string): AgentResult {
  return baseEnvelope({
    operation_id: "op-8-merge-approval",
    agent: "human-approver",
    status: "succeeded",
    proposed_state: "ready-to-merge",
    current_state_observed: "awaiting-human-decision",
    reason: "human approves shipping the verified implementation",
    created_at: createdAt,
    output_artifacts: [artifact(MERGE_APPROVAL_ARTIFACT_ID, "approval")],
    evidence_refs: [{ artifact_id: MERGE_APPROVAL_ARTIFACT_ID }],
    refine_approval: {
      decision: "ship",
      spec_version: "",
      acceptance_criteria_version: "",
      rationale: "human approves shipping the verified implementation",
    },
  });
}

// --- Sub-agent 6: Merge (ready-to-merge -> done, T28) ---

export function mergeEnvelope(createdAt: string): AgentResult {
  const guard_checks = MERGE_GUARDS.map((guard) =>
    buildMergeGuardCheck({ guard, status: "passed", notes: `observed ${guard}` }),
  );
  const merge_record = buildMergeRecord({
    ticket_id: TICKET_ID,
    source_branch: `feat/${TICKET_SLUG}`,
    target_branch: "main",
    approved_commit_sha: IMPLEMENT_COMMIT,
    merge_commit_sha: "deadbeef",
    merge_strategy: "merge",
    merged_at: createdAt,
    verification_artifact_id: VERIFY_ARTIFACT_ID,
    review_artifact_id: REVIEW_ARTIFACT_ID,
    human_approval_id: MERGE_APPROVAL_ARTIFACT_ID,
  });
  const merge_analysis: MergeAnalysis = buildMergeAnalysis({
    result: "merged",
    source_branch: `feat/${TICKET_SLUG}`,
    target_branch: "main",
    approved_commit_sha: IMPLEMENT_COMMIT,
    merge_strategy: "merge",
    guard_checks,
    conflict_detected: false,
    merge_record,
    reason: "all merge guards validated; merged into main",
  });
  return baseEnvelope({
    operation_id: "op-9-merge",
    agent: "dsf-merge",
    status: "succeeded",
    proposed_state: "done",
    current_state_observed: "ready-to-merge",
    reason: "merge executed with every guard passing",
    created_at: createdAt,
    output_artifacts: [artifact(MERGE_RECORD_ARTIFACT_ID, "merge-record")],
    evidence_refs: [{ artifact_id: MERGE_RECORD_ARTIFACT_ID }],
    merge_analysis,
  });
}