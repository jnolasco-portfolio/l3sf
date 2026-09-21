import { test } from "node:test";
import assert from "node:assert/strict";

import {
  AGENT_RESULT_STATUSES,
  ARTIFACT_TYPES,
  ENVELOPE_INSTRUCTION,
  ENVELOPE_KINDS,
  DispatchEnvelopeSchema,
  extractEnvelope,
  flattenEnvelope,
  isRateLimitedOutput,
  tryExtractFromOpencodeJsonLines,
  type Envelope,
  type FlattenedEnvelope,
} from "../../lib/engine/envelope.ts";

const BASE_FRAME = {
  operation_id: "op-001",
  ticket_id: ".scratch/dsf-v0/issues/01-triage.md",
  agent: "dsf-triage",
  status: "succeeded",
  proposed_state: null,
  current_state_observed: "needs-triage",
  reason: "stub",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2025-01-01T00:00:00Z",
};

const TRIAGE_ANALYSIS = {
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
};

function makeTriageEnvelope(overrides: Record<string, unknown> = {}): unknown {
  return {
    ...BASE_FRAME,
    kind: "triage",
    triage_analysis: TRIAGE_ANALYSIS,
    ...overrides,
  };
}

const REFINE_ANALYSIS = {
  spec_path: ".scratch/dsf-v0/spec.md",
  spec_version: "1.0.0",
  acceptance_criteria_version: "1.0.0",
  elements: [
    "problem_statement",
    "goals_and_non_goals",
    "user_or_system_behavior",
    "functional_requirements",
    "non_functional_requirements",
    "testable_acceptance_criteria",
    "edge_cases",
    "error_handling_requirements",
    "dependencies",
    "data_and_migration_considerations",
    "security_and_privacy_considerations",
    "observability_requirements",
    "rollback_considerations",
    "applicable_adrs",
    "open_questions",
  ],
};

function makeRefineEnvelope(overrides: Record<string, unknown> = {}): unknown {
  return {
    ...BASE_FRAME,
    agent: "dsf-refine",
    status: "succeeded",
    proposed_state: "spec-awaiting-human",
    current_state_observed: "ready-to-spec",
    kind: "refine",
    refine_analysis: REFINE_ANALYSIS,
    ...overrides,
  };
}

const IMPLEMENT_ANALYSIS_COMMIT = {
  commit_sha: "abc1234567",
  spec_version: "1.0.0",
  acceptance_criteria_version: "1.0.0",
  files_changed: ["src/a.ts"],
  tests_added: ["tests/a.test.ts"],
  known_limitations: [],
  scope_change: false,
  scope_change_reason: null,
};

const IMPLEMENT_ANALYSIS_SCOPE = {
  commit_sha: null,
  spec_version: "1.0.0",
  acceptance_criteria_version: "1.0.0",
  files_changed: [],
  tests_added: [],
  known_limitations: [],
  scope_change: true,
  scope_change_reason: "needs an extra dependency",
};

function makeImplementEnvelope(overrides: Record<string, unknown> = {}): unknown {
  return {
    ...BASE_FRAME,
    agent: "dsf-implement",
    status: "succeeded",
    proposed_state: "ready-for-ci",
    current_state_observed: "ready-to-implement",
    kind: "implement",
    implement_analysis: IMPLEMENT_ANALYSIS_COMMIT,
    ...overrides,
  };
}

const REVIEW_ANALYSIS = {
  result: "approved",
  reviewed_commit_sha: "abc1234567",
  findings: [],
  reason: "no blocking findings",
};

function makeReviewEnvelope(overrides: Record<string, unknown> = {}): unknown {
  return {
    ...BASE_FRAME,
    agent: "dsf-review",
    status: "succeeded",
    proposed_state: "ready-for-verify",
    current_state_observed: "ready-for-review",
    kind: "review",
    review_analysis: REVIEW_ANALYSIS,
    ...overrides,
  };
}

const VERIFICATION_ANALYSIS = {
  commit_sha: "abc1234567",
  acceptance_criteria_results: [
    {
      criterion_id: "AC-001",
      status: "passed",
      evidence_refs: [],
      notes: "ok",
    },
  ],
  commands_run: ["npm test"],
  environment: {
    operating_system: "linux",
    runtime_versions: { node: "v22" },
    dependency_lock_hash: null,
  },
  result: "passed",
};

function makeVerifyEnvelope(overrides: Record<string, unknown> = {}): unknown {
  return {
    ...BASE_FRAME,
    agent: "dsf-verify",
    status: "succeeded",
    proposed_state: "awaiting-human-decision",
    current_state_observed: "ready-for-verify",
    kind: "verify",
    verification_analysis: VERIFICATION_ANALYSIS,
    ...overrides,
  };
}

const MERGE_GUARDS = [
  "target_branch_correct",
  "approved_commit_current",
  "human_merge_approval_valid",
  "review_approval_valid",
  "verification_evidence_valid",
  "no_unresolved_blocking_findings",
  "merge_strategy_authorized",
  "branch_protection_satisfied",
];

const MERGE_ANALYSIS = {
  result: "merged",
  source_branch: "feat/02-merge",
  target_branch: "main",
  approved_commit_sha: "abc1234567",
  merge_strategy: "merge",
  guard_checks: MERGE_GUARDS.map((guard) => ({
    guard,
    status: "passed",
    notes: `observed ${guard}`,
  })),
  conflict_detected: false,
  merge_record: {
    ticket_id: ".scratch/dsf-v0/issues/02-merge.md",
    source_branch: "feat/02-merge",
    target_branch: "main",
    approved_commit_sha: "abc1234567",
    merge_commit_sha: "deadbeef123",
    merge_strategy: "merge",
    merged_at: "2025-01-01T00:00:02Z",
    verification_artifact_id: "verification-1",
    review_artifact_id: "review-1",
    human_approval_id: "approval-1",
  },
  reason: "merged into main",
};

function makeMergeEnvelope(overrides: Record<string, unknown> = {}): unknown {
  return {
    ...BASE_FRAME,
    agent: "dsf-merge",
    status: "succeeded",
    proposed_state: "done",
    current_state_observed: "ready-to-merge",
    kind: "merge",
    merge_analysis: MERGE_ANALYSIS,
    ...overrides,
  };
}

const CI_STEPS = [
  {
    name: "typecheck and tests",
    command: "npm run typecheck && npm test",
    kind: "static-analysis",
    ok: true,
    exit_code: 0,
    stdout: "all checks passed",
    stderr: "",
    duration_ms: 1250,
  },
];

// Mirrors the cross-field split the schema enforces: a passed run never names
// a failure classification; a failed run always does.
const CI_ANALYSIS_PASSED = {
  result: "passed",
  failure_classification: null,
  reason: "all CI steps passed",
  steps: CI_STEPS,
};

const CI_ANALYSIS_FAILED = {
  result: "failed",
  failure_classification: "test",
  reason: "CI failed",
  steps: CI_STEPS,
};

function makeCiEnvelope(overrides: Record<string, unknown> = {}): unknown {
  return {
    ...BASE_FRAME,
    agent: "dsf-orchestrator",
    status: "succeeded",
    proposed_state: "ready-for-review",
    current_state_observed: "ready-for-ci",
    kind: "ci",
    ci_analysis: CI_ANALYSIS_PASSED,
    ...overrides,
  };
}

const REFINE_APPROVAL = {
  decision: "approve_refinement",
  spec_version: "1.0.0",
  acceptance_criteria_version: "1.0.0",
  rationale: "approved at spec 1.0.0",
};

function makeHumanGateEnvelope(overrides: Record<string, unknown> = {}): unknown {
  return {
    ...BASE_FRAME,
    agent: "human-approver",
    status: "succeeded",
    proposed_state: "ready-to-implement",
    current_state_observed: "spec-awaiting-human",
    kind: "human_gate",
    refine_approval: REFINE_APPROVAL,
    ...overrides,
  };
}

test("ENVELOPE_KINDS contains the canonical envelope kinds", () => {
  assert.deepEqual(
    [...ENVELOPE_KINDS].sort(),
    [
      "ci",
      "human_gate",
      "implement",
      "merge",
      "refine",
      "review",
      "triage",
      "verify",
    ],
  );
});

// --- triage variant ---

test("envelope: triage accepts a well-formed envelope", () => {
  const env = makeTriageEnvelope();
  const result = DispatchEnvelopeSchema.safeParse(env);
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.kind, "triage");
  }
});

test("envelope: triage rejects an out-of-union work_type", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeTriageEnvelope({
      triage_analysis: {
        ...TRIAGE_ANALYSIS,
        classification: {
          ...TRIAGE_ANALYSIS.classification,
          work_type: "banana",
        },
      },
    }),
  );
  assert.equal(result.success, false);
});

test("envelope: triage rejects a missing triage_analysis", () => {
  const env = makeTriageEnvelope();
  const { triage_analysis: _dropped, ...without } = env as Record<string, unknown>;
  void _dropped;
  const result = DispatchEnvelopeSchema.safeParse(without);
  assert.equal(result.success, false);
});

// --- refine variant ---

test("envelope: refine accepts a well-formed envelope", () => {
  const result = DispatchEnvelopeSchema.safeParse(makeRefineEnvelope());
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.kind, "refine");
  }
});

test("envelope: refine rejects an out-of-union element", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeRefineEnvelope({
      refine_analysis: {
        ...REFINE_ANALYSIS,
        elements: [...REFINE_ANALYSIS.elements, "banana"],
      },
    }),
  );
  assert.equal(result.success, false);
});

test("envelope: refine rejects an empty spec_version", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeRefineEnvelope({
      refine_analysis: { ...REFINE_ANALYSIS, spec_version: "" },
    }),
  );
  assert.equal(result.success, false);
});

// --- implement variant ---

test("envelope: implement accepts a commit proposal (T11)", () => {
  const result = DispatchEnvelopeSchema.safeParse(makeImplementEnvelope());
  assert.equal(result.success, true);
});

test("envelope: implement accepts a commit artifact without content_sha256 (E2E shape)", () => {
  // Real worker shape from the Phase D implement dispatch: the commit record
  // has no content hash (the git sha is the artifact_id) nor a created_at.
  const result = DispatchEnvelopeSchema.safeParse(
    makeImplementEnvelope({
      output_artifacts: [
        {
          type: "commit",
          artifact_id: "commit-34ad442eed538fb8d90feeff210a0210340f19dd",
          uri: "file:///tmp/capstone-todo/.git/refs/heads/master",
          description: "Implementation commit for ticket 01 — Express bootstrap with /healthz",
        },
      ],
    }),
  );
  assert.equal(result.success, true);
});

// Ticket 24: auto-derive `artifact_id` from `sha` for commit/merge records.
// LLMs reason "sha is the id" and emit `{type:"commit", sha}` without a
// separate artifact_id; the engine should fill `commit-<sha>` deterministically
// so `allEvidenceResolved` (ticket 21) and the audit log can join the
// artifact_id back to the commit SHA.
test("RecordArtifactSchema: auto-derives artifact_id from sha for commit (ticket 24)", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeImplementEnvelope({
      output_artifacts: [
        {
          type: "commit",
          uri: "file:///tmp/capstone-todo/.git/HEAD",
          sha: "1c9813d24e3f0d69ca10a54b0340f4190f2e942b",
        },
      ],
    }),
  );
  assert.equal(result.success, true, `expected success; got ${JSON.stringify(result, null, 2)}`);
  if (result.success) {
    const art = (result.data as { output_artifacts: Array<Record<string, unknown>> })
      .output_artifacts[0]!;
    assert.equal(
      art.artifact_id,
      "commit-1c9813d24e3f0d69ca10a54b0340f4190f2e942b",
      "auto-derives commit-<sha>",
    );
  }
});

test("RecordArtifactSchema: preserves an explicit artifact_id (ticket 24)", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeImplementEnvelope({
      output_artifacts: [
        {
          type: "commit",
          artifact_id: "commit-explicit-id",
          uri: "file:///tmp/capstone-todo/.git/HEAD",
          sha: "abcdef0123456789abcdef0123456789abcdef01",
        },
      ],
    }),
  );
  assert.equal(result.success, true);
  if (result.success) {
    const art = (result.data as { output_artifacts: Array<Record<string, unknown>> })
      .output_artifacts[0]!;
    assert.equal(art.artifact_id, "commit-explicit-id", "explicit artifact_id wins over sha");
  }
});

test("RecordArtifactSchema: merge-record without artifact_id derives merge-<sha> (ticket 24)", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeImplementEnvelope({
      output_artifacts: [
        {
          type: "merge-record",
          uri: "file:///tmp/capstone-todo/.git/refs/heads/master",
          sha: "feedfacefeedfacefeedfacefeedfacefeedface",
        },
      ],
    }),
  );
  assert.equal(result.success, true);
  if (result.success) {
    const art = (result.data as { output_artifacts: Array<Record<string, unknown>> })
      .output_artifacts[0]!;
    assert.equal(
      art.artifact_id,
      "merge-feedfacefeedfacefeedfacefeedfacefeedface",
      "merge-record uses merge-<sha> prefix",
    );
  }
});

test("RecordArtifactSchema: still rejects a commit with neither artifact_id nor sha (ticket 24)", () => {
  // A commit record without a SHA is meaningless — the engine must still
  // refuse so the worker can't ship an unidentifiable artifact.
  const result = DispatchEnvelopeSchema.safeParse(
    makeImplementEnvelope({
      output_artifacts: [
        {
          type: "commit",
          uri: "file:///tmp/capstone-todo/.git/HEAD",
        },
      ],
    }),
  );
  assert.equal(result.success, false, "commit without artifact_id AND without sha must refuse");
});

// Ticket 27: output_artifacts lenient spellings — `url` alias for `uri`,
// and `diff` / `commit_message` as commit-adjacent record types. LLMs
// naturally reach for `url` (a synonym for `uri`) and emit diff /
// commit_message rows alongside the commit record (run18 ticket 01).
test("RecordArtifactSchema: `url` is accepted as an alias for `uri` (ticket 27)", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeImplementEnvelope({
      output_artifacts: [
        {
          type: "commit",
          artifact_id: "commit-explicit-id",
          url: "file:///tmp/capstone-todo/.git/commit/abc123",
          sha: "abc1234567",
        },
      ],
    }),
  );
  assert.equal(result.success, true, `url alias refused: ${JSON.stringify(result, null, 2).slice(0, 400)}`);
  if (result.success) {
    const art = (result.data as { output_artifacts: Array<Record<string, unknown>> })
      .output_artifacts[0]!;
    assert.equal(art.uri, "file:///tmp/capstone-todo/.git/commit/abc123");
    assert.equal(art.url, undefined, "url field is stripped after alias");
  }
});

test("RecordArtifactSchema: `diff` type with sha auto-derives diff-<sha> (ticket 27)", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeImplementEnvelope({
      output_artifacts: [
        {
          type: "diff",
          url: "file:///tmp/capstone-todo/.git/diff/abc123",
          sha: "abc1234567",
        },
      ],
    }),
  );
  assert.equal(result.success, true, `diff row refused: ${JSON.stringify(result, null, 2).slice(0, 400)}`);
  if (result.success) {
    const art = (result.data as { output_artifacts: Array<Record<string, unknown>> })
      .output_artifacts[0]!;
    assert.equal(art.artifact_id, "diff-abc1234567");
    assert.equal(art.uri, "file:///tmp/capstone-todo/.git/diff/abc123");
  }
});

test("RecordArtifactSchema: `commit_message` type with sha auto-derives commit_message-<sha> (ticket 27)", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeImplementEnvelope({
      output_artifacts: [
        {
          type: "commit_message",
          url: "file:///tmp/capstone-todo/.git/commit_message/abc123",
          sha: "abc1234567",
        },
      ],
    }),
  );
  assert.equal(result.success, true, `commit_message row refused: ${JSON.stringify(result, null, 2).slice(0, 400)}`);
  if (result.success) {
    const art = (result.data as { output_artifacts: Array<Record<string, unknown>> })
      .output_artifacts[0]!;
    assert.equal(art.artifact_id, "commit_message-abc1234567");
  }
});

test("RecordArtifactSchema: full run18 envelope shape — commit + diff + commit_message rows all parse (ticket 27)", () => {
  // The full run18 ticket 01 implement envelope: 3 rows with mixed uri/url,
  // explicit artifact_ids, and the new types. Pre-fix this failed
  // ENVELOPE_VALIDATION_FAILED on rows 1 and 2.
  const result = DispatchEnvelopeSchema.safeParse(
    makeImplementEnvelope({
      output_artifacts: [
        {
          type: "commit",
          artifact_id: "commit-ffb5f155cbfd2c149b4a78b7c61985eafc285c4d",
          url: "file://tmp/capstone-todo/.git/commit/ffb5f155cbfd2c149b4a78b7c61985eafc285c4d",
        },
        {
          type: "diff",
          artifact_id: "diff-ffb5f155cbfd2c149b4a78b7c61985eafc285c4d",
          url: "file://tmp/capstone-todo/.git/diff/ffb5f155cbfd2c149b4a78b7c61985eafc285c4d",
        },
        {
          type: "commit_message",
          artifact_id: "commit_message-ffb5f155cbfd2c149b4a78b7c61985eafc285c4d",
          url: "file://tmp/capstone-todo/.git/commit_message/ffb5f155cbfd2c149b4a78b7c61985eafc285c4d",
        },
      ],
    }),
  );
  assert.equal(result.success, true, `3-row envelope refused: ${JSON.stringify(result, null, 2).slice(0, 600)}`);
});

test("envelope: implement accepts a scope-change stop (T12)", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeImplementEnvelope({
      status: "human_decision_required",
      proposed_state: "awaiting-human-decision",
      implement_analysis: IMPLEMENT_ANALYSIS_SCOPE,
    }),
  );
  assert.equal(result.success, true);
});

test("envelope: implement rejects scope_change=true with a non-null commit_sha", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeImplementEnvelope({
      implement_analysis: {
        ...IMPLEMENT_ANALYSIS_SCOPE,
        commit_sha: "abc1234567",
      },
    }),
  );
  assert.equal(result.success, false);
});

test("envelope: implement rejects scope_change=false with a null commit_sha", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeImplementEnvelope({
      implement_analysis: {
        ...IMPLEMENT_ANALYSIS_COMMIT,
        commit_sha: null,
      },
    }),
  );
  assert.equal(result.success, false);
});

test("envelope: implement rejects an invalid commit_sha shape", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeImplementEnvelope({
      implement_analysis: {
        ...IMPLEMENT_ANALYSIS_COMMIT,
        commit_sha: "not-a-sha",
      },
    }),
  );
  assert.equal(result.success, false);
});

// --- review variant ---

test("envelope: review accepts a well-formed envelope (approved)", () => {
  const result = DispatchEnvelopeSchema.safeParse(makeReviewEnvelope());
  assert.equal(result.success, true);
});

test("envelope: review rejects an out-of-union dimension", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeReviewEnvelope({
      review_analysis: {
        ...REVIEW_ANALYSIS,
        findings: [
          {
            finding_id: "f-1",
            dimension: "banana",
            severity: "blocking",
            file: "x",
            location: "1",
            description: "d",
            impact: "i",
            recommendation: "r",
          },
        ],
      },
    }),
  );
  assert.equal(result.success, false);
});

test("envelope: review rejects an out-of-union result", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeReviewEnvelope({
      review_analysis: { ...REVIEW_ANALYSIS, result: "approvedish" },
    }),
  );
  assert.equal(result.success, false);
});

// --- verify variant ---

test("envelope: verify accepts a well-formed envelope (passed)", () => {
  const result = DispatchEnvelopeSchema.safeParse(makeVerifyEnvelope());
  assert.equal(result.success, true);
});

test("envelope: verify rejects an out-of-union criterion status", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeVerifyEnvelope({
      verification_analysis: {
        ...VERIFICATION_ANALYSIS,
        acceptance_criteria_results: [
          {
            ...VERIFICATION_ANALYSIS.acceptance_criteria_results[0],
            status: "unknown",
          },
        ],
      },
    }),
  );
  assert.equal(result.success, false);
});

test("envelope: verify rejects a non-SHA commit_sha", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeVerifyEnvelope({
      verification_analysis: { ...VERIFICATION_ANALYSIS, commit_sha: "xyz" },
    }),
  );
  assert.equal(result.success, false);
});

// --- merge variant ---

test("envelope: merge accepts a well-formed envelope (merged)", () => {
  const result = DispatchEnvelopeSchema.safeParse(makeMergeEnvelope());
  assert.equal(result.success, true);
});

test("envelope: merge rejects an out-of-union strategy", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeMergeEnvelope({
      merge_analysis: { ...MERGE_ANALYSIS, merge_strategy: "fast-forward" },
    }),
  );
  assert.equal(result.success, false);
});

test("envelope: merge rejects a guard_checks entry with an unknown guard", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeMergeEnvelope({
      merge_analysis: {
        ...MERGE_ANALYSIS,
        guard_checks: [
          { guard: "banana", status: "passed", notes: "n" },
        ],
      },
    }),
  );
  assert.equal(result.success, false);
});

// --- ci variant ---

test("envelope: ci accepts a passed run with a null failure_classification", () => {
  const result = DispatchEnvelopeSchema.safeParse(makeCiEnvelope());
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.kind, "ci");
  }
});

test("envelope: ci accepts a failed run that names its failure_classification", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeCiEnvelope({ ci_analysis: CI_ANALYSIS_FAILED }),
  );
  assert.equal(result.success, true);
});

test("envelope: ci rejects a passed run that names a failure_classification", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeCiEnvelope({
      ci_analysis: { ...CI_ANALYSIS_PASSED, failure_classification: "dependency" },
    }),
  );
  assert.equal(result.success, false);
});

test("envelope: ci rejects a failed run with a null failure_classification", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeCiEnvelope({
      ci_analysis: { ...CI_ANALYSIS_FAILED, failure_classification: null },
    }),
  );
  assert.equal(result.success, false);
});

test("envelope: ci rejects a missing ci_analysis", () => {
  const env = makeCiEnvelope();
  const { ci_analysis: _dropped, ...without } = env as Record<string, unknown>;
  const result = DispatchEnvelopeSchema.safeParse(without);
  assert.equal(result.success, false);
});

test("envelope: ci rejects an out-of-union step kind", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeCiEnvelope({
      ci_analysis: {
        ...CI_ANALYSIS_PASSED,
        steps: [{ ...CI_STEPS[0]!, kind: "banana" }],
      },
    }),
  );
  assert.equal(result.success, false);
});

// --- human_gate variant ---

test("envelope: human_gate accepts a well-formed envelope", () => {
  const result = DispatchEnvelopeSchema.safeParse(makeHumanGateEnvelope());
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.kind, "human_gate");
  }
});

test("envelope: human_gate rejects an out-of-union decision", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeHumanGateEnvelope({
      refine_approval: { ...REFINE_APPROVAL, decision: "maybe" },
    }),
  );
  assert.equal(result.success, false);
});

test("envelope: human_gate rejects a missing refine_approval", () => {
  const env = makeHumanGateEnvelope();
  const { refine_approval: _dropped, ...without } = env as Record<string, unknown>;
  void _dropped;
  const result = DispatchEnvelopeSchema.safeParse(without);
  assert.equal(result.success, false);
});

// --- shared frame checks ---

test("envelope: rejects a missing operation_id", () => {
  const env = makeTriageEnvelope({ operation_id: "" });
  const result = DispatchEnvelopeSchema.safeParse(env);
  assert.equal(result.success, false);
});

test("envelope: rejects an out-of-union status", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeTriageEnvelope({ status: "approvedish" }),
  );
  assert.equal(result.success, false);
});

test("envelope: rejects an out-of-union kind", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeTriageEnvelope({ kind: "sidekick" }),
  );
  assert.equal(result.success, false);
});

// --- extractEnvelope ---

test("extractEnvelope: parses a single well-formed <agent_result> block", () => {
  const env = makeTriageEnvelope();
  const stdout = `preamble prose\n<agent_result>${JSON.stringify(env)}</agent_result>\nepilogue\n`;
  const result = extractEnvelope(stdout);
  assert.ok("envelope" in result, "expected envelope");
  if ("envelope" in result) {
    assert.equal(result.envelope.kind, "triage");
    assert.equal(result.raw, JSON.stringify(env));
  }
});

test("extractEnvelope: returns the LAST block when there are multiple", () => {
  const first = makeTriageEnvelope({
    operation_id: "op-first",
    triage_analysis: {
      ...TRIAGE_ANALYSIS,
      classification: { ...TRIAGE_ANALYSIS.classification, urgency: "low" },
    },
  });
  const last = makeTriageEnvelope({
    operation_id: "op-last",
    triage_analysis: {
      ...TRIAGE_ANALYSIS,
      classification: { ...TRIAGE_ANALYSIS.classification, urgency: "high" },
    },
  });
  const stdout =
    `<agent_result>${JSON.stringify(first)}</agent_result>\n` +
    `some narration in between\n` +
    `<agent_result>${JSON.stringify(last)}</agent_result>\n`;
  const result = extractEnvelope(stdout);
  assert.ok("envelope" in result, "expected envelope");
  if ("envelope" in result) {
    assert.equal(result.envelope.kind, "triage");
    assert.equal(result.envelope.operation_id, "op-last");
    if (result.envelope.kind === "triage") {
      assert.equal(
        result.envelope.triage_analysis.classification.urgency,
        "high",
      );
    }
  }
});

test("extractEnvelope: ENVELOPE_NOT_FOUND when there is no closing tag", () => {
  const result = extractEnvelope("<agent_result>not closed");
  assert.ok("error" in result);
  if ("error" in result) {
    assert.equal(result.error.code, "ENVELOPE_NOT_FOUND");
  }
});

test("extractEnvelope: ENVELOPE_NOT_FOUND when there is a closing tag with no matching opening tag", () => {
  const result = extractEnvelope("only a closing tag </agent_result>");
  assert.ok("error" in result);
  if ("error" in result) {
    assert.equal(result.error.code, "ENVELOPE_NOT_FOUND");
  }
});

test("extractEnvelope: ENVELOPE_MALFORMED_JSON when the inner body is not JSON", () => {
  const result = extractEnvelope("<agent_result>not json</agent_result>");
  assert.ok("error" in result);
  if ("error" in result) {
    assert.equal(result.error.code, "ENVELOPE_MALFORMED_JSON");
  }
});

test("extractEnvelope: repairs an envelope wrapped in a markdown code fence inside the tags", () => {
  const json = JSON.stringify(makeTriageEnvelope());
  const stdout =
    `<agent_result>\n\`\`\`json\n${json}\n\`\`\`\n</agent_result>`;
  const result = extractEnvelope(stdout);
  assert.ok("envelope" in result, "fence-wrapped envelope should be repaired");
  if ("envelope" in result) {
    assert.equal(result.envelope.kind, "triage");
  }
});

test("extractEnvelope: repairs a stray extra closing brace after an array-element object", () => {
  const env = makeTriageEnvelope();
  // The real-world refine failure shape: an `output_artifacts` element object
  // "closed twice" — `}`, newline, then a second `}` before the array closes.
  // jsonrepair bails ("Unexpected character ','") and only dropping the stray
  // closer recovers it.
  const json = JSON.stringify(env).replace("]", "}\n  ]");
  const stdout = `<agent_result>${json}</agent_result>`;
  const result = extractEnvelope(stdout);
  assert.ok("envelope" in result, "stray closer should be repaired");
  if ("envelope" in result) {
    assert.equal(result.envelope.kind, "triage");
  }
});

test("extractEnvelope: stray-closer repair preserves all envelope fields", () => {
  const env = makeTriageEnvelope() as {
    kind: "triage";
    operation_id: string;
    triage_analysis: { classification: { urgency: string } };
  };
  const json = JSON.stringify(env).replace("]", "}\n  ]");
  const result = extractEnvelope(`<agent_result>${json}</agent_result>`);
  assert.ok("envelope" in result, "stray closer should be repaired");
  if ("envelope" in result) {
    assert.equal(result.envelope.kind, "triage");
    assert.equal(result.envelope.operation_id, env.operation_id);
    if (result.envelope.kind === "triage") {
      assert.equal(
        result.envelope.triage_analysis.classification.urgency,
        env.triage_analysis.classification.urgency,
      );
    }
  }
});

test("extractEnvelope: repairs a valid object surrounded by prose inside the tags", () => {
  const json = JSON.stringify(makeTriageEnvelope());
  const stdout = `<agent_result>\nLet me check the workspace first.\n${json}\nAll done.\n</agent_result>`;
  const result = extractEnvelope(stdout);
  assert.ok("envelope" in result, "prose-prefixed envelope should be repaired");
  if ("envelope" in result) {
    assert.equal(result.envelope.kind, "triage");
  }
});

test("extractEnvelope: repairs a trailing comma before the closing brace", () => {
  const full = JSON.stringify(makeTriageEnvelope());
  const trailingCommaJson = full.replace(/\}\s*$/, ",\n}");
  const stdout = `<agent_result>${trailingCommaJson}</agent_result>`;
  const result = extractEnvelope(stdout);
  assert.ok("envelope" in result, "trailing-comma object should be repaired");
  if ("envelope" in result) {
    assert.equal(result.envelope.kind, "triage");
  }
});

test("extractEnvelope: repairs an unclosed array before parent close brace", () => {
  // The LLM sometimes omits the `]` that closes an array, then writes `}}`
  // to close the parent objects, producing a structural JSON error.
  // Pattern: `"notes":["foo"]}}` instead of `"notes":["foo"]}`.
  const raw =
    '{"status":"succeeded","agent":"dsf-triage","ticket_id":"t.md",' +
    '"proposed_state":"ready-to-spec","reason":"r",' +
    '"triage_analysis":{"classification":{"work_type":"feature","urgency":"medium","impact":"medium","dependencies":[],"risks":[]},' +
    '"duplicate_analysis":{"is_duplicate":false,"candidate_ticket_ids":[],"notes":["Ticket 01 is distinct."]}' +
    ',"proposed_transition":"T02"}}';
  const stdout = `<agent_result>${raw}</agent_result>`;
  const result = extractEnvelope(stdout);
  assert.ok("envelope" in result, "unclosed-array emission should be repaired");
  if ("envelope" in result) {
    assert.equal(result.envelope.kind, "triage");
    assert.equal(result.envelope.status, "succeeded");
  }
});

test("extractEnvelope: wraps bare attrs AND drops the stray trailing closer (run15 triage shape)", () => {
  // Regression for the e2e run15 Phase-B refusal at 07:32:46Z. The triage
  // worker emitted the envelope body as BARE attributes (no surrounding { })
  // AND appended a stray extra closing brace — the archived body counts
  // 3 opens / 4 closes (1439-byte stdout, body between <agent_result> tags).
  // Plain `{...}` wrap still leaves the extra closer (fails "Extra data");
  // only jsonrepair of the wrapped candidate reconciles both defects.
  const stdout = `<agent_result>
  "status": "succeeded",
  "triage_analysis": {
    "classification": {
      "work_type": "feature",
      "urgency": "medium",
      "impact": "medium"
    }
  },
  "proposed_state": "ready-to-spec",
  "reason": "valid"
}
</agent_result>`;
  const result = extractEnvelope(stdout);
  assert.ok("envelope" in result, "bare-attrs plus stray closer should be repaired together");
  if ("envelope" in result) {
    assert.equal(result.envelope.kind, "triage");
    assert.equal(result.envelope.status, "succeeded");
    assert.equal(result.envelope.proposed_state, "ready-to-spec");
  }
});

test("extractEnvelope: repairs missing outer braces around JSON object content", () => {
  // The LLM occasionally omits the surrounding { and }, emitting bare
  // key-value pairs inside <agent_result>.
  const stdout = `<agent_result>
  "kind": "triage",
  "status": "succeeded",
  "ticket_id": "t.md",
  "agent": "dsf-triage",
  "proposed_state": "ready-to-spec",
  "reason": "valid"
</agent_result>`;
  const result = extractEnvelope(stdout);
  assert.ok("envelope" in result, "missing-braces emission should be repaired");
  if ("envelope" in result) {
    assert.equal(result.envelope.kind, "triage");
    assert.equal(result.envelope.status, "succeeded");
  }
});

test("extractEnvelope: parses XML-like agent_result tags with JSON-array text content", () => {
  // The worker occasionally emits XML-like tags instead of JSON.
  // Leaf values that are JSON arrays/objects must be parsed back.
  const stdout = `<agent_result>
  <operation_id>dispatch-04</operation_id>
  <ticket_id>t.md</ticket_id>
  <agent>dsf-triage</agent>
  <status>succeeded</status>
  <proposed_state>ready-to-spec</proposed_state>
  <current_state_observed>needs-triage</current_state_observed>
  <reason>valid</reason>
  <output_artifacts>[]</output_artifacts>
  <evidence_refs>[{"artifact_id":"a.md"},{"artifact_id":"b.md"}]</evidence_refs>
  <warnings>[]</warnings>
  <errors>[]</errors>
  <created_at>2026-01-01T00:00:00Z</created_at>
  <triage_analysis>
    <classification>
      <work_type>feature</work_type>
      <urgency>low</urgency>
      <impact>medium</impact>
      <dependencies>["dep1","dep2"]</dependencies>
      <risks>["risk1"]</risks>
    </classification>
    <duplicate_analysis>
      <is_duplicate>false</is_duplicate>
      <candidate_ticket_ids>[]</candidate_ticket_ids>
      <similarity_reason>none</similarity_reason>
      <recommended_action>continue_investigation</recommended_action>
    </duplicate_analysis>
  </triage_analysis>
</agent_result>`;
  const result = extractEnvelope(stdout);
  assert.ok("envelope" in result, "XML-like emission should parse");
  if ("envelope" in result) {
    assert.equal(result.envelope.kind, "triage");
    assert.equal(result.envelope.status, "succeeded");
    assert.equal(result.envelope.output_artifacts.length, 0);
    assert.equal(result.envelope.evidence_refs.length, 2);
    assert.equal(result.envelope.evidence_refs[0]!.artifact_id, "a.md");
    assert.deepEqual(result.envelope.triage_analysis.classification.dependencies, ["dep1", "dep2"]);
  }
});

test("extractEnvelope: defaults an empty-string operation_id", () => {
  const envelope = makeTriageEnvelope({
    operation_id: "",
  }) as Record<string, unknown>;
  const stdout = `<agent_result>${JSON.stringify(envelope)}</agent_result>`;
  const result = extractEnvelope(stdout);
  assert.ok("envelope" in result, "empty operation_id should be defaulted");
  if ("envelope" in result) {
    assert.match(result.envelope.operation_id, /^dispatch-/);
  }
});

test("extractEnvelope: defaults a missing status to succeeded", () => {
  const envelope = makeTriageEnvelope({
    status: undefined,
  }) as Record<string, unknown>;
  const stdout = `<agent_result>${JSON.stringify(envelope)}</agent_result>`;
  const result = extractEnvelope(stdout);
  assert.ok("envelope" in result, "missing status should be defaulted");
  if ("envelope" in result) {
    assert.equal(result.envelope.status, "succeeded");
  }
});

test("extractEnvelope: drops an evidence_ref lacking artifact_id and records a warning", () => {
  const envelope = makeTriageEnvelope({
    evidence_refs: [
      { artifact_id: "/tmp/kept-artifact.md" },
      { description: "read lib/state-machine.ts" },
    ],
  }) as Record<string, unknown>;
  const stdout = `<agent_result>${JSON.stringify(envelope)}</agent_result>`;
  const result = extractEnvelope(stdout);
  assert.ok("envelope" in result, "bad evidence_ref should be dropped");
  if ("envelope" in result) {
    assert.equal(result.envelope.evidence_refs.length, 1);
    assert.equal(
      result.envelope.evidence_refs[0]!.artifact_id,
      "/tmp/kept-artifact.md",
    );
    assert.ok(
      result.envelope.warnings.some((w: string) =>
        w.includes("evidence_refs"),
      ),
      "expected a warning naming the dropped refs",
    );
  }
});

test("extractEnvelope: ENVELOPE_VALIDATION_FAILED when status is an invalid enum", () => {
  const result = extractEnvelope(
    `<agent_result>${JSON.stringify({ kind: "triage", status: "unknown" })}</agent_result>`,
  );
  assert.ok("error" in result);
  if ("error" in result) {
    assert.equal(result.error.code, "ENVELOPE_VALIDATION_FAILED");
  }
});

test("extractEnvelope: ENVELOPE_VALIDATION_FAILED when required string fields are empty", () => {
  // Status is defaulted to succeeded; operation_id is defaulted. But an
  // empty ticket_id (falsy) and empty agent (falsy) still fail min(1).
  const result = extractEnvelope(
    `<agent_result>${JSON.stringify({ kind: "triage", ticket_id: "", agent: "" })}</agent_result>`,
  );
  assert.ok("error" in result);
  if ("error" in result) {
    assert.equal(result.error.code, "ENVELOPE_VALIDATION_FAILED");
  }
});

test("extractEnvelope: tolerates leading/trailing whitespace inside the tags", () => {
  const env = makeTriageEnvelope();
  const stdout = `<agent_result>\n  ${JSON.stringify(env)}\n  </agent_result>`;
  const result = extractEnvelope(stdout);
  assert.ok("envelope" in result);
});

// --- discriminated-union exhaustive check ---

test("envelope: each variant round-trips through JSON parse and validation", () => {
  const variants = [
    makeTriageEnvelope(),
    makeRefineEnvelope(),
    makeImplementEnvelope(),
    makeCiEnvelope(),
    makeReviewEnvelope(),
    makeVerifyEnvelope(),
    makeMergeEnvelope(),
    makeHumanGateEnvelope(),
  ];
  for (const env of variants) {
    const stdout = `<agent_result>${JSON.stringify(env)}</agent_result>`;
    const result = extractEnvelope(stdout);
    assert.ok(
      "envelope" in result,
      `variant ${(env as { kind?: string }).kind} should parse`,
    );
    if ("envelope" in result) {
      assert.equal(result.envelope.kind, (env as { kind: Envelope["kind"] }).kind);
    }
  }
});

// --- flattenEnvelope (the decision procedure's flat view, ticket 06) ---

const ALL_BLOCK_KEYS = [
  "triage_analysis",
  "refine_analysis",
  "refine_approval",
  "implement_analysis",
  "review_analysis",
  "verification_analysis",
  "merge_analysis",
  "ci_analysis",
] as const;

test("AGENT_RESULT_STATUSES exposes the five canonical statuses", () => {
  assert.deepEqual([...AGENT_RESULT_STATUSES], [
    "succeeded",
    "needs_info",
    "blocked",
    "failed",
    "human_decision_required",
  ]);
});

test("flattenEnvelope: copies the frame fields and routes exactly one analysis block by kind", () => {
  const cases: ReadonlyArray<{
    env: unknown;
    kind: Envelope["kind"];
    blockKey: (typeof ALL_BLOCK_KEYS)[number];
  }> = [
    { env: makeTriageEnvelope(), kind: "triage", blockKey: "triage_analysis" },
    { env: makeRefineEnvelope(), kind: "refine", blockKey: "refine_analysis" },
    { env: makeImplementEnvelope(), kind: "implement", blockKey: "implement_analysis" },
    { env: makeCiEnvelope(), kind: "ci", blockKey: "ci_analysis" },
    { env: makeReviewEnvelope(), kind: "review", blockKey: "review_analysis" },
    { env: makeVerifyEnvelope(), kind: "verify", blockKey: "verification_analysis" },
    { env: makeMergeEnvelope(), kind: "merge", blockKey: "merge_analysis" },
    { env: makeHumanGateEnvelope(), kind: "human_gate", blockKey: "refine_approval" },
  ];
  for (const { env, kind, blockKey } of cases) {
    const flat = flattenEnvelope(env as Envelope);
    assert.equal(flat.operation_id, "op-001", `${kind}: frame passthrough of operation_id`);
    assert.equal(flat.status, "succeeded", `${kind}: frame passthrough of status`);
    assert.equal(flat.reason, "stub", `${kind}: frame passthrough of reason`);
    assert.ok(flat[blockKey] !== null, `${kind}: expected ${blockKey} to be populated`);
    for (const other of ALL_BLOCK_KEYS) {
      if (other !== blockKey) {
        assert.equal(flat[other], null, `${kind}: expected ${other} to be null`);
      }
    }
  }
});

test("extractEnvelope: opencode JSON-lines — wraps <agent_result> in text events", () => {
  const env = {
    kind: "triage",
    operation_id: "op-1",
    ticket_id: "T01",
    agent: "dsf-triage",
    status: "succeeded",
    proposed_state: "ready-to-spec",
    current_state_observed: "needs-triage",
    reason: "triage complete",
    output_artifacts: [],
    evidence_refs: [],
    warnings: [],
    errors: [],
    created_at: "2026-01-01T00:00:00.000Z",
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
        similarity_reason: "no match found",
        recommended_action: "continue_investigation",
      },
    },
  };
  const jsonLines = [
    '{"type":"step_start","timestamp":1700000000000}',
    '{"type":"text","timestamp":1700000001000,"part":{"type":"text","text":"Thinking...\\n<agent_result>' + JSON.stringify(env) + '</agent_result>"}}',
    '{"type":"step_finish","timestamp":1700000002000}',
  ].join("\n");
  const result = extractEnvelope(jsonLines);
  assert.ok("envelope" in result, "expected envelope from opencode JSON-lines");
  if ("envelope" in result) {
    assert.equal(result.envelope.kind, "triage");
    assert.equal(result.envelope.proposed_state, "ready-to-spec");
  }
});

test("extractEnvelope: opencode JSON-lines — no text events returns ENVELOPE_NOT_FOUND", () => {
  const jsonLines = '{"type":"step_start","timestamp":1700000000000}\n{"type":"step_finish","timestamp":1700000002000}';
  const result = extractEnvelope(jsonLines);
  assert.ok("error" in result, "expected error when no text events");
  if ("error" in result) {
    assert.equal(result.error.code, "ENVELOPE_NOT_FOUND");
  }
});

test("extractEnvelope: opencode JSON-lines — empty stdout returns ENVELOPE_NOT_FOUND", () => {
  const result = extractEnvelope("");
  assert.ok("error" in result);
  if ("error" in result) {
    assert.equal(result.error.code, "ENVELOPE_NOT_FOUND");
  }
});

test("extractEnvelope: coerces string-boolean is_duplicate variants onto valid literals", () => {
  const cases: Array<{ input: unknown; expected: "uncertain" | boolean }> = [
    { input: true, expected: true },
    { input: "true", expected: true },
    { input: "yes", expected: true },
    { input: false, expected: false },
    { input: "false", expected: false },
    { input: "no", expected: false },
    { input: null, expected: false },
    { input: "", expected: false },
    { input: "uncertain", expected: "uncertain" },
    { input: "maybe", expected: "uncertain" },
    { input: "n/a", expected: false },
  ];
  for (const { input, expected } of cases) {
    const raw = {
      kind: "triage",
      operation_id: "op-1",
      ticket_id: "T01",
      agent: "dsf-triage",
      status: "succeeded",
      proposed_state: "ready-to-spec",
      current_state_observed: "needs-triage",
      reason: "triage complete",
      output_artifacts: [],
      evidence_refs: [],
      warnings: [],
      errors: [],
      created_at: "2026-01-01T00:00:00.000Z",
      triage_analysis: {
        classification: {
          work_type: "feature",
          urgency: "medium",
          impact: "medium",
          dependencies: [],
          risks: [],
        },
        duplicate_analysis: {
          is_duplicate: input,
          candidate_ticket_ids: [],
          similarity_reason: "no match found",
          recommended_action: "continue_investigation",
        },
      },
    };
    const result = extractEnvelope(`<agent_result>${JSON.stringify(raw)}</agent_result>`);
    assert.ok("envelope" in result, `input ${JSON.stringify(input)} should produce an envelope`);
    if ("envelope" in result) {
      const triageAnalysis = (result.envelope as unknown as Record<string, unknown>).triage_analysis as { duplicate_analysis?: { is_duplicate?: unknown } } | undefined;
      const dup = triageAnalysis?.duplicate_analysis;
      assert.equal(dup?.is_duplicate, expected, `input ${JSON.stringify(input)} -> ${expected}`);
    }
  }
});
// --- rate-limit detection ---

test("isRateLimitedOutput: flags the openroute provider's whole-family exhaustion message", () => {
  assert.equal(
    isRateLimitedOutput(
      "All models exhausted: 8 routes checked (7 rate-limited or on cooldown). Retry later.",
    ),
    true,
  );
});

test("isRateLimitedOutput: flags rate-limit and cooldown phrases", () => {
  assert.equal(isRateLimitedOutput("Rate limited by the provider"), true);
  assert.equal(isRateLimitedOutput("model is on cooldown"), true);
  assert.equal(isRateLimitedOutput("too many requests, slow down"), true);
});

test("isRateLimitedOutput: ignores ordinary envelope output", () => {
  assert.equal(isRateLimitedOutput("<agent_result>{}</agent_result>"), false);
  assert.equal(isRateLimitedOutput(""), false);
});

test("extractEnvelope: returns RATE_LIMITED before attempting envelope parsing", () => {
  const result = extractEnvelope(
    "All models exhausted: 2 routes checked (2 rate-limited or on cooldown)",
  );
  assert.ok("error" in result);
  if ("error" in result) {
    assert.equal(result.error.code, "RATE_LIMITED");
  }
});

// --- kind inference and defaulting (extraction fallbacks) ---

test("extractEnvelope: infers kind from proposed_state when no analysis block is present", () => {
  // With no analysis block, only the triage family can validate: the
  // extractor supplies a default triage_analysis, while refine/implement
  // kinds have no default block and fail downstream validation.
  const triageStates = ["ready-to-spec", "needs-info", "needs-triage", "anything-else"] as const;
  for (const proposed_state of triageStates) {
    const result = extractEnvelope(
      `<agent_result>${JSON.stringify({
        status: "succeeded",
        proposed_state,
        ticket_id: "t.md",
        agent: "dsf-triage",
        current_state_observed: "needs-triage",
        created_at: "2026-01-01T00:00:00Z",
      })}</agent_result>`,
    );
    assert.ok("envelope" in result, `proposed_state ${proposed_state} should extract as triage`);
    if ("envelope" in result) {
      assert.equal(result.envelope.kind, "triage");
    }
  }
  for (const proposed_state of ["ready-to-implement", "awaiting-review"] as const) {
    const result = extractEnvelope(
      `<agent_result>${JSON.stringify({
        status: "succeeded",
        proposed_state,
        ticket_id: "t.md",
        agent: "dsf-triage",
        current_state_observed: "needs-triage",
        created_at: "2026-01-01T00:00:00Z",
      })}</agent_result>`,
    );
    assert.ok("error" in result, `proposed_state ${proposed_state} without a block cannot validate`);
    if ("error" in result) {
      assert.equal(result.error.code, "ENVELOPE_VALIDATION_FAILED");
    }
  }
});

test("extractEnvelope: defaults a missing triage_analysis when kind resolves to triage", () => {
  const result = extractEnvelope(
    `<agent_result>${JSON.stringify({
      status: "succeeded",
      proposed_state: "ready-to-spec",
      ticket_id: "t.md",
      agent: "dsf-triage",
      current_state_observed: "needs-triage",
      created_at: "2026-01-01T00:00:00Z",
    })}</agent_result>`,
  );
  assert.ok("envelope" in result);
  if ("envelope" in result && result.envelope.kind === "triage") {
    assert.equal(result.envelope.triage_analysis.classification.work_type, "feature");
    assert.equal(result.envelope.triage_analysis.duplicate_analysis.is_duplicate, false);
  }
});

test("extractEnvelope: infers proposed_state from kind when it is null", () => {
  // Each case carries the kind's full analysis block (via the maker helpers)
  // so only proposed_state is missing and the default kicks in.
  const cases: Array<{ env: unknown; expectedState: string }> = [
    { env: makeTriageEnvelope({ proposed_state: null }), expectedState: "ready-to-spec" },
    { env: makeRefineEnvelope({ proposed_state: null }), expectedState: "spec-awaiting-human" },
    { env: makeImplementEnvelope({ proposed_state: null }), expectedState: "ready-for-ci" },
    { env: makeReviewEnvelope({ proposed_state: null }), expectedState: "ready-for-verify" },
    { env: makeVerifyEnvelope({ proposed_state: null }), expectedState: "awaiting-human-decision" },
    { env: makeMergeEnvelope({ proposed_state: null }), expectedState: "done" },
    { env: makeCiEnvelope({ proposed_state: null }), expectedState: "ready-for-review" },
    { env: makeHumanGateEnvelope({ proposed_state: null }), expectedState: "spec-awaiting-human" },
  ];
  for (const { env, expectedState } of cases) {
    const kind = (env as { kind: string }).kind;
    const result = extractEnvelope(`<agent_result>${JSON.stringify(env)}</agent_result>`);
    assert.ok("envelope" in result, `kind ${kind} should extract`);
    if ("envelope" in result) {
      assert.equal(result.envelope.proposed_state, expectedState, `kind ${kind}`);
    }
  }
});

test("extractEnvelope: defaults missing frame fields on minimal input", () => {
  const result = extractEnvelope(`<agent_result>{"kind":"triage"}</agent_result>`);
  assert.ok("envelope" in result);
  if ("envelope" in result) {
    assert.match(result.envelope.operation_id, /^dispatch-/);
    assert.equal(result.envelope.status, "succeeded");
    assert.equal(result.envelope.ticket_id, "unknown");
    assert.equal(result.envelope.agent, "dsf-triage");
    assert.equal(result.envelope.current_state_observed, "needs-triage");
    assert.deepEqual(result.envelope.output_artifacts, []);
    assert.deepEqual(result.envelope.evidence_refs, []);
    assert.deepEqual(result.envelope.warnings, []);
    assert.deepEqual(result.envelope.errors, []);
    assert.equal(result.envelope.reason, "LLM-generated envelope");
  }
});

// --- direct JSON-lines helper ---

test("tryExtractFromOpencodeJsonLines: concatenates text events and finds the envelope", () => {
  const env = makeTriageEnvelope({ operation_id: "op-jsonlines" });
  const textEvents = [
    { type: "step_start", timestamp: 1700000000000 },
    {
      type: "text",
      timestamp: 1700000001000,
      part: { type: "text", text: "Thinking...\n" },
    },
    {
      type: "text",
      timestamp: 1700000001001,
      part: {
        type: "text",
        text: `<agent_result>${JSON.stringify(env)}</agent_result>`,
      },
    },
    { type: "step_finish", timestamp: 1700000002000 },
  ];
  const jsonLines = textEvents.map((e) => JSON.stringify(e)).join("\n");
  const result = tryExtractFromOpencodeJsonLines(jsonLines);
  assert.ok("envelope" in result);
  if ("envelope" in result) {
    assert.equal(result.envelope.operation_id, "op-jsonlines");
  }
});

test("tryExtractFromOpencodeJsonLines: ENVELOPE_NOT_FOUND without text events", () => {
  const result = tryExtractFromOpencodeJsonLines(
    '{"type":"step_start","timestamp":1700000000000}\n{"type":"step_finish","timestamp":1700000002000}',
  );
  assert.ok("error" in result);
  if ("error" in result) {
    assert.equal(result.error.code, "ENVELOPE_NOT_FOUND");
  }
});

// --- surface exports (regression: the barrel must expose the split modules) ---

test("module surface: ENVELOPE_INSTRUCTION and ARTIFACT_TYPES remain exported", () => {
  assert.ok(ENVELOPE_INSTRUCTION.includes("<agent_result>"));
  assert.ok(ENVELOPE_INSTRUCTION.includes("</agent_result>"));
  assert.deepEqual([...ARTIFACT_TYPES].sort(), [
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
  ]);
});

test("module surface: flattenEnvelope returns a FlattenedEnvelope", () => {
  const flat = flattenEnvelope(makeMergeEnvelope() as Envelope);
  const asFlattened: FlattenedEnvelope = flat;
  assert.equal(asFlattened.status, "succeeded");
  assert.equal(asFlattened.merge_analysis!.result, "merged");
});

test("extractEnvelope coerces scalar-string array fields to arrays", () => {
  // Regression test for when the LLM emits array fields as scalars
  // (e.g. `dependencies: ""` or `risks: "low"`). An empty string carries no
  // item and becomes an empty array; a non-empty string is wrapped.
  const raw = `<agent_result>{
    "status": "succeeded",
    "agent": "dsf-triage",
    "ticket_id": "t.md",
    "proposed_state": "ready-to-spec",
    "reason": "r",
    "triage_analysis": {
      "classification": {
        "work_type": "setup",
        "urgency": "medium",
        "impact": "high",
        "dependencies": "",
        "risks": "low"
      },
      "duplicate_analysis": {
        "is_duplicate": false,
        "candidate_ticket_ids": []
      }
    }
  }</agent_result>`;
  const result = extractEnvelope(raw);
  assert.ok("envelope" in result, "should extract envelope without error");
  if ("envelope" in result && result.envelope.kind === "triage") {
    const classification = result.envelope.triage_analysis.classification;
    assert.deepEqual(classification.dependencies, [], "empty-string dependencies -> []");
    assert.deepEqual(classification.risks, ["low"], "scalar-string risks wrapped into array");
    assert.equal(classification.work_type, "feature", "invalid work_type coerced to feature");
  }
});

test("extractEnvelope coerces object-typed array fields to arrays", () => {
  // Regression test for when the LLM emits valid JSON but with wrong types
  // (e.g. dependencies as an object instead of an array).
  const raw = `<agent_result>{
    "status": "succeeded",
    "agent": "dsf-triage",
    "ticket_id": "t.md",
    "proposed_state": "ready-to-spec",
    "reason": "r",
    "triage_analysis": {
      "classification": {
        "work_type": "feature",
        "urgency": "medium",
        "impact": "medium",
        "dependencies": {"01": "bootstrap", "02": "repo"},
        "risks": {"r1": "risk1"}
      },
      "duplicate_analysis": {
        "is_duplicate": false,
        "candidate_ticket_ids": [],
        "notes": ["none"]
      }
    }
  }</agent_result>`;
  const result = extractEnvelope(raw);
  assert.ok("envelope" in result, "should extract envelope without error");
  if ("envelope" in result) {
    const deps = (result.envelope as unknown as Record<string, unknown>)
      .triage_analysis as { classification?: { dependencies?: unknown } } | undefined;
    const depValue = deps?.classification?.dependencies;
    assert.ok(Array.isArray(depValue), "dependencies should be coerced to array");
    if (Array.isArray(depValue)) {
      assert.equal(depValue.length, 2, "should have 2 dependency values");
      assert.equal(depValue[0], "bootstrap");
      assert.equal(depValue[1], "repo");
    }
  }
});
