import { test } from "node:test";
import assert from "node:assert/strict";

import {
  AGENT_RESULT_STATUSES,
  ARTIFACT_TYPES,
  ENVELOPE_INSTRUCTION,
  ENVELOPE_KINDS,
  DispatchEnvelopeSchema,
  flattenEnvelope,
  type Envelope,
  type FlattenedEnvelope,
} from "../../lib/engine/envelope.ts";

const BASE_FRAME = {
  operation_id: "op-001",
  ticket_id: ".scratch/l3sf-v0/issues/01-triage.md",
  agent: "l3sf-triage",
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
  body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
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
  spec_path: ".scratch/l3sf-v0/spec.md",
  spec_version: "1.0.0",
  acceptance_criteria_version: "1.0.0",
  elements: [
    "problem_statement",
    "proposed_solution",
    "out_of_scope",
    "user_stories",
    "functional_requirements",
    "non_functional_requirements",
    "testing_strategy",
    "testable_acceptance_criteria",
    "edge_cases",
    "error_handling_requirements",
    "external_dependencies",
    "codebase_anchors",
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
    agent: "l3sf-refine",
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

// The third state (ticket `implementation-ground-truth/02`): a dispatch
// that ended without a commit and whose reason is not a divergence.
const IMPLEMENT_ANALYSIS_INCOMPLETE = {
  commit_sha: null,
  spec_version: "1.0.0",
  acceptance_criteria_version: "1.0.0",
  files_changed: ["src/a.ts"],
  tests_added: [],
  known_limitations: [],
  scope_change: false,
  scope_change_reason: null,
  incomplete_reason: "tool-loop budget exhausted at 40 steps; no commit landed",
};

function makeImplementEnvelope(overrides: Record<string, unknown> = {}): unknown {
  return {
    ...BASE_FRAME,
    agent: "l3sf-implement",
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
    agent: "l3sf-review",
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
    agent: "l3sf-verify",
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
    ticket_id: ".scratch/l3sf-v0/issues/02-merge.md",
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
    agent: "l3sf-merge",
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
    agent: "l3sf-orchestrator",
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

test("envelope: implement accepts an incomplete stop (T12)", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeImplementEnvelope({
      status: "human_decision_required",
      proposed_state: "awaiting-human-decision",
      implement_analysis: IMPLEMENT_ANALYSIS_INCOMPLETE,
    }),
  );
  assert.equal(result.success, true);
});

test("envelope: implement accepts a committed analysis that omits incomplete_reason", () => {
  // The field is defaulted on the wire: a model that omits it on a
  // committed envelope parses cleanly.
  const result = DispatchEnvelopeSchema.safeParse(
    makeImplementEnvelope({ implement_analysis: IMPLEMENT_ANALYSIS_COMMIT }),
  );
  assert.equal(result.success, true);
});

test("envelope: implement rejects an analysis that is both a divergence and incomplete", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeImplementEnvelope({
      implement_analysis: {
        ...IMPLEMENT_ANALYSIS_INCOMPLETE,
        scope_change: true,
        scope_change_reason: "needs an extra dependency",
      },
    }),
  );
  assert.equal(result.success, false);
});

test("envelope: implement rejects an incomplete stop that claims a commit", () => {
  const result = DispatchEnvelopeSchema.safeParse(
    makeImplementEnvelope({
      implement_analysis: {
        ...IMPLEMENT_ANALYSIS_INCOMPLETE,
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

// --- surface exports (regression: the barrel must expose the split modules) ---

test("module surface: ENVELOPE_INSTRUCTION (deprecated, parse phase) and ARTIFACT_TYPES remain exported", () => {
  // Parse phase: the prompt no longer carries ENVELOPE_INSTRUCTION (the tool loop
  // returns a typed envelope via Output.object); the constant is retained as a
  // deprecated marker that points at the replacement.
  assert.ok(ENVELOPE_INSTRUCTION.includes("DEPRECATED"));
  assert.ok(ENVELOPE_INSTRUCTION.includes("Output.object"));
  assert.deepEqual([...ARTIFACT_TYPES].sort(), [
    "acceptance-criteria",
    "approval",
    "build-log",
    "commit",
    "diff",
    "merge-record",
    "note",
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

// --- feedback block (ticket ci-audit-trail/02; closes ADR-0025 G5) ---

test("envelope: feedback block is optional — absent feedback parses cleanly", () => {
  // AC10 (a): absent feedback is valid.
  const result = DispatchEnvelopeSchema.safeParse(makeCiEnvelope());
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.feedback, undefined);
  }
});

test("envelope: feedback block accepts a single field — partial feedback is valid", () => {
  // AC10 (b): partial feedback (one field set, others omitted) is valid.
  const result = DispatchEnvelopeSchema.safeParse(
    makeCiEnvelope({ feedback: { instruction_clarity: "spec was clear" } }),
  );
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.feedback?.instruction_clarity, "spec was clear");
    assert.equal(result.data.feedback?.ambiguity, undefined);
    assert.equal(result.data.feedback?.workflow_friction, undefined);
    assert.equal(result.data.feedback?.tooling_friction, undefined);
    assert.equal(result.data.feedback?.what_went_well, undefined);
    assert.equal(result.data.feedback?.proposal, undefined);
  }
});

test("envelope: feedback block accepts all six fields — full feedback is valid", () => {
  // AC10 (c): full feedback (all six fields set) is valid.
  const result = DispatchEnvelopeSchema.safeParse(
    makeCiEnvelope({
      feedback: {
        instruction_clarity: "spec was clear",
        ambiguity: "none observed",
        workflow_friction: "none observed",
        tooling_friction: "Lemonade quantization drops tools; fallback corrective retry fired",
        what_went_well: "honest statuses, time-bounding, cold-start discipline",
        proposal: "Add a per-step timeout (G1)",
      },
    }),
  );
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.feedback?.proposal, "Add a per-step timeout (G1)");
  }
});

test("envelope: feedback block rejects empty-string fields — omit, don't write empty", () => {
  // AC10 (d): empty-string fields are rejected (omit, don't write "").
  const result = DispatchEnvelopeSchema.safeParse(
    makeCiEnvelope({ feedback: { instruction_clarity: "" } }),
  );
  assert.equal(result.success, false, "empty-string feedback field must refuse");
});

test("flattenEnvelope: carries the feedback block when present", () => {
  // AC10 (e): FlattenedEnvelope carries the feedback block when present.
  const env = makeCiEnvelope({
    feedback: { instruction_clarity: "spec was clear", proposal: "fix G1" },
  });
  const flat = flattenEnvelope(env as Envelope);
  assert.equal(flat.feedback?.instruction_clarity, "spec was clear");
  assert.equal(flat.feedback?.proposal, "fix G1");
});

test("flattenEnvelope: feedback is undefined when the envelope omits it", () => {
  const flat = flattenEnvelope(makeCiEnvelope() as Envelope);
  assert.equal(flat.feedback, undefined);
});
