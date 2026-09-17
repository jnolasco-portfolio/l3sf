import { test } from "node:test";
import assert from "node:assert/strict";

import {
  AGENT_RESULT_STATUSES,
  ARTIFACT_TYPES,
  validateAgentResult,
  type AgentResult,
} from "../lib/agent-result.ts";
import {
  SPEC_ELEMENTS,
  buildRefineApproval,
  buildRefineAnalysis,
} from "../lib/refine-analysis.ts";
import { buildImplementAnalysis } from "../lib/implement-analysis.ts";
import { buildCiAnalysis, type CiStepResult } from "../lib/ci-classification.ts";
import {
  buildAcceptanceCriterionResult,
  buildVerificationAnalysis,
  buildVerificationEnvironment,
} from "../lib/verify-analysis.ts";
import {
  MERGE_GUARDS,
  buildMergeAnalysis,
  buildMergeGuardCheck,
  buildMergeRecord,
  type MergeAnalysis,
} from "../lib/merge-analysis.ts";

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

function makeAgentResult(
  overrides: Partial<AgentResult> = {},
): AgentResult {
  return {
    operation_id: "op-001",
    ticket_id: ".scratch/dsf-v0/issues/01-x.md",
    agent: "dsf-triage",
    status: "succeeded",
    proposed_state: "needs-info",
    current_state_observed: "needs-triage",
    reason: "missing context",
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

test("AGENT_RESULT_STATUSES contains the five canonical statuses", () => {
  assert.deepEqual(
    [...AGENT_RESULT_STATUSES].sort(),
    ["blocked", "failed", "human_decision_required", "needs_info", "succeeded"],
  );
});

test("ARTIFACT_TYPES contains the ten canonical artifact types", () => {
  assert.deepEqual(
    [...ARTIFACT_TYPES].sort(),
    [
      "acceptance-criteria",
      "approval",
      "build-log",
      "commit",
      "diff",
      "merge-record",
      "review",
      "specification",
      "test-report",
      "verification",
    ],
  );
});

test("validateAgentResult: accepts a well-formed envelope", () => {
  const result = validateAgentResult(makeAgentResult());
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.result.operation_id, "op-001");
    assert.equal(result.result.proposed_state, "needs-info");
  }
});

test("validateAgentResult: rejects non-objects", () => {
  assert.equal(validateAgentResult(null).ok, false);
  assert.equal(validateAgentResult("string").ok, false);
  assert.equal(validateAgentResult(42).ok, false);
  assert.equal(validateAgentResult([]).ok, false);
});

test("validateAgentResult: collects multiple issues", () => {
  const result = validateAgentResult({});
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.length > 1);
  }
});

test("validateAgentResult: rejects when operation_id is empty", () => {
  const result = validateAgentResult(makeAgentResult({ operation_id: "" }));
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(
      result.issues.some((i) => i.path === "operation_id"),
    );
  }
});

test("validateAgentResult: rejects when status is invalid", () => {
  const result = validateAgentResult(
    makeAgentResult({ status: "unknown" as never }),
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.path === "status"));
  }
});

test("validateAgentResult: accepts proposed_state = null", () => {
  const result = validateAgentResult(
    makeAgentResult({ proposed_state: null }),
  );
  assert.equal(result.ok, true);
});

test("validateAgentResult: rejects proposed_state that is neither string nor null", () => {
  const result = validateAgentResult(
    makeAgentResult({ proposed_state: 42 as never }),
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.path === "proposed_state"));
  }
});

test("validateAgentResult: rejects malformed output_artifact entries", () => {
  const result = validateAgentResult(
    makeAgentResult({
      output_artifacts: [
        {
          artifact_id: "x",
          type: "unknown" as never,
          uri: "u",
          content_sha256: "h",
          created_at: "2025-01-01T00:00:00Z",
        },
      ],
    }),
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.path === "output_artifacts"));
  }
});

test("validateAgentResult: accepts valid output_artifacts", () => {
  const result = validateAgentResult(
    makeAgentResult({
      output_artifacts: [
        {
          artifact_id: "art-1",
          type: "specification",
          uri: "file://spec.md",
          content_sha256: "abc",
          created_at: "2025-01-01T00:00:00Z",
        },
      ],
    }),
  );
  assert.equal(result.ok, true);
});

test("validateAgentResult: rejects evidence_refs missing artifact_id", () => {
  const result = validateAgentResult(
    makeAgentResult({ evidence_refs: [{ artifact_id: "" }] }),
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.path === "evidence_refs"));
  }
});

test("validateAgentResult: rejects warnings that contain non-strings", () => {
  const result = validateAgentResult(
    makeAgentResult({ warnings: ["ok", 42 as never] }),
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.path === "warnings"));
  }
});

test("validateAgentResult: rejects errors that contain non-strings", () => {
  const result = validateAgentResult(
    makeAgentResult({ errors: ["err", null as never] }),
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.path === "errors"));
  }
});

test("validateAgentResult: rejects missing created_at", () => {
  const result = validateAgentResult(
    makeAgentResult({ created_at: "" }),
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((i) => i.path === "created_at"));
  }
});

test("validateAgentResult: rejects triage_analysis with an out-of-union work_type", () => {
  const result = validateAgentResult(
    makeAgentResult({
      agent: "dsf-triage",
      triage_analysis: {
        classification: {
          work_type: "banana" as never,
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
      },
    }),
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(
      result.issues.some((i) => i.path === "triage_analysis"),
      "expected a triage_analysis-level issue",
    );
  }
});

test("validateAgentResult: accepts a well-formed refine_analysis block", () => {
  const refineAnalysis = buildRefineAnalysis({
    spec_path: ".scratch/dsf-v0/spec.md",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
  });
  const result = validateAgentResult(
    makeAgentResult({
      agent: "dsf-refine",
      refine_analysis: refineAnalysis,
    }),
  );
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.result.refine_analysis, refineAnalysis);
  }
});

test("validateAgentResult: treats an absent refine_analysis as null", () => {
  const wire = makeAgentResult({ refine_analysis: null });
  const { refine_analysis: _dropped, ...without } = wire;
  void _dropped;
  const result = validateAgentResult(without);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.result.refine_analysis, null);
  }
});

test("validateAgentResult: rejects refine_analysis with an unknown element", () => {
  const result = validateAgentResult(
    makeAgentResult({
      agent: "dsf-refine",
      refine_analysis: {
        spec_path: ".scratch/dsf-v0/spec.md",
        spec_version: "1.0.0",
        acceptance_criteria_version: "1.0.0",
        elements: ["banana", ...SPEC_ELEMENTS] as never[],
      },
    }),
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(
      result.issues.some((i) => i.path === "refine_analysis"),
      "expected a refine_analysis-level issue",
    );
  }
});

test("validateAgentResult: accepts a well-formed refine_approval block", () => {
  const refineApproval = buildRefineApproval({
    decision: "approve_refinement",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    rationale: "approved at spec 1.0.0 / ac 1.0.0",
  });
  const result = validateAgentResult(
    makeAgentResult({
      agent: "human-approver",
      refine_approval: refineApproval,
    }),
  );
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.result.refine_approval, refineApproval);
  }
});

test("validateAgentResult: treats an absent refine_approval as null", () => {
  const wire = makeAgentResult({ refine_approval: null });
  const { refine_approval: _dropped, ...without } = wire;
  void _dropped;
  const result = validateAgentResult(without);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.result.refine_approval, null);
  }
});

test("validateAgentResult: rejects refine_approval with an out-of-union decision", () => {
  const result = validateAgentResult(
    makeAgentResult({
      agent: "human-approver",
      refine_approval: {
        decision: "nope" as never,
        spec_version: "1.0.0",
        acceptance_criteria_version: "1.0.0",
        rationale: "should be one of the refinement decisions",
      },
    }),
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(
      result.issues.some((i) => i.path === "refine_approval"),
      "expected a refine_approval-level issue",
    );
  }
});

test("validateAgentResult: accepts a well-formed implement_analysis block", () => {
  const implementAnalysis = buildImplementAnalysis({
    commit_sha: "abc1234",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.1.0",
    files_changed: ["src/a.ts"],
  });
  const result = validateAgentResult(
    makeAgentResult({
      agent: "dsf-implement",
      status: "succeeded",
      implement_analysis: implementAnalysis,
    }),
  );
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.result.implement_analysis, implementAnalysis);
  }
});

test("validateAgentResult: treats an absent implement_analysis as null", () => {
  const wire = makeAgentResult({ implement_analysis: null });
  const { implement_analysis: _dropped, ...without } = wire;
  void _dropped;
  const result = validateAgentResult(without);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.result.implement_analysis, null);
  }
});

test("validateAgentResult: rejects implement_analysis with an inconsistent scope change", () => {
  const result = validateAgentResult(
    makeAgentResult({
      agent: "dsf-implement",
      implement_analysis: {
        commit_sha: "abc1234",
        spec_version: "1.0.0",
        acceptance_criteria_version: "1.1.0",
        files_changed: [],
        tests_added: [],
        known_limitations: [],
        scope_change: true,
        scope_change_reason: "needs a new data migration",
      },
    }),
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(
      result.issues.some((i) => i.path === "implement_analysis"),
      "expected an implement_analysis-level issue",
    );
  }
});

test("validateAgentResult: accepts a well-formed ci_analysis block", () => {
  const ciAnalysis = buildCiAnalysis({
    result: "passed",
    failure_classification: null,
    reason: "all 4 CI steps passed",
    steps: [makeCiStep(), makeCiStep({ name: "typecheck", kind: "static-analysis" })],
  });
  const result = validateAgentResult(
    makeAgentResult({
      agent: "human-approver",
      status: "succeeded",
      ci_analysis: ciAnalysis,
    }),
  );
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.result.ci_analysis?.result, "passed");
    assert.equal(result.result.ci_analysis?.steps.length, 2);
  }
});

test("validateAgentResult: treats an absent ci_analysis as null", () => {
  const wire = makeAgentResult({ ci_analysis: null });
  const { ci_analysis: _dropped, ...without } = wire;
  void _dropped;
  const result = validateAgentResult(without);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.result.ci_analysis, null);
  }
});

test("validateAgentResult: rejects ci_analysis with a classification on a passed run", () => {
  const result = validateAgentResult(
    makeAgentResult({
      ci_analysis: {
        result: "passed",
        failure_classification: "test",
        reason: "inconsistent",
        steps: [makeCiStep()],
      },
    }),
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(
      result.issues.some((i) => i.path === "ci_analysis"),
      "expected a ci_analysis-level issue",
    );
  }
});

test("validateAgentResult: accepts a well-formed verification_analysis block", () => {
  const verificationAnalysis = buildVerificationAnalysis({
    commit_sha: "abc1234",
    acceptance_criteria_results: [
      buildAcceptanceCriterionResult({
        criterion_id: "AC-001",
        status: "passed",
        evidence_refs: [{ artifact_id: "verification-1" }],
        notes: "verified via npm run test",
      }),
    ],
    commands_run: ["npm run test"],
    environment: buildVerificationEnvironment({
      operating_system: "linux",
      runtime_versions: { node: "v22.20.3" },
      dependency_lock_hash: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6",
    }),
    result: "passed",
  });
  const result = validateAgentResult(
    makeAgentResult({
      agent: "dsf-verify",
      status: "succeeded",
      verification_analysis: verificationAnalysis,
    }),
  );
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.result.verification_analysis, verificationAnalysis);
  }
});

test("validateAgentResult: treats an absent verification_analysis as null", () => {
  const wire = makeAgentResult({ verification_analysis: null });
  const { verification_analysis: _dropped, ...without } = wire;
  void _dropped;
  const result = validateAgentResult(without);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.result.verification_analysis, null);
  }
});

test("validateAgentResult: rejects verification_analysis with a passed result over a failed criterion", () => {
  const result = validateAgentResult(
    makeAgentResult({
      agent: "dsf-verify",
      verification_analysis: buildVerificationAnalysis({
        commit_sha: "abc1234",
        acceptance_criteria_results: [
          buildAcceptanceCriterionResult({
            criterion_id: "AC-002",
            status: "failed",
            evidence_refs: [{ artifact_id: "verification-1" }],
            notes: "assertion failed",
          }),
        ],
        commands_run: ["npm run test"],
        environment: buildVerificationEnvironment({ operating_system: "linux" }),
        result: "passed",
      }) as Partial<never> & ReturnType<typeof buildVerificationAnalysis>,
    }),
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(
      result.issues.some((i) => i.path === "verification_analysis"),
      "expected a verification_analysis-level issue",
    );
  }
});

function makeMergeBlock(overrides: Partial<MergeAnalysis> = {}): MergeAnalysis {
  return buildMergeAnalysis({
    result: "merged",
    source_branch: "feat/09-merge",
    target_branch: "main",
    approved_commit_sha: "abc1234",
    merge_strategy: "merge",
    guard_checks: MERGE_GUARDS.map((guard) =>
      buildMergeGuardCheck({ guard, status: "passed", notes: `observed ${guard}` }),
    ),
    conflict_detected: false,
    merge_record: buildMergeRecord({
      ticket_id: ".scratch/dsf-v0/issues/09-merge-sub-agent.md",
      source_branch: "feat/09-merge",
      target_branch: "main",
      approved_commit_sha: "abc1234",
      merge_commit_sha: "deadbeef",
      merge_strategy: "merge",
      merged_at: "2025-01-01T00:00:02Z",
      verification_artifact_id: "verification-1",
      review_artifact_id: "review-1",
      human_approval_id: "approval-1",
    }),
    reason: "all merge guards validated; merged into main",
    ...overrides,
  });
}

test("validateAgentResult: accepts a well-formed merge_analysis block", () => {
  const result = validateAgentResult(
    makeAgentResult({
      agent: "dsf-merge",
      status: "succeeded",
      merge_analysis: makeMergeBlock(),
    }),
  );
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.result.merge_analysis, makeMergeBlock());
  }
});

test("validateAgentResult: treats an absent merge_analysis as null", () => {
  const wire = makeAgentResult({ merge_analysis: null });
  const { merge_analysis: _dropped, ...without } = wire;
  void _dropped;
  const result = validateAgentResult(without);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.result.merge_analysis, null);
  }
});

test("validateAgentResult: rejects merge_analysis that claims merged with a failed guard", () => {
  const result = validateAgentResult(
    makeAgentResult({
      agent: "dsf-merge",
      merge_analysis: makeMergeBlock({
        guard_checks: [
          buildMergeGuardCheck({
            guard: "target_branch_correct",
            status: "failed",
            notes: "target resolved to develop, not main",
          }),
          ...MERGE_GUARDS.filter((g) => g !== "target_branch_correct").map(
            (guard) =>
              buildMergeGuardCheck({ guard, status: "passed", notes: `observed ${guard}` }),
          ),
        ],
      }) as Partial<never> & ReturnType<typeof buildMergeAnalysis>,
    }),
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(
      result.issues.some((i) => i.path === "merge_analysis"),
      "expected a merge_analysis-level issue",
    );
  }
});