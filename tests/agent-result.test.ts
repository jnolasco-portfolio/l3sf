import { test } from "node:test";
import assert from "node:assert/strict";

import {
  AGENT_RESULT_STATUSES,
  ARTIFACT_TYPES,
  validateAgentResult,
  type AgentResult,
} from "../lib/agent-result.ts";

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