import { test } from "node:test";
import assert from "node:assert/strict";

import type { AuditEvent } from "../lib/audit-log.ts";
import {
  ACCEPTANCE_CRITERION_STATUSES,
  EVIDENCE_REF_KINDS,
  VERIFICATION_RESULTS,
  allCriteriaPassed,
  buildAcceptanceCriterionResult,
  buildVerificationAnalysis,
  failingCriteria,
  formatAcceptanceCriteriaSummary,
  formatFailingCriteria,
  formatUnverifiedCriteria,
  hasCriterionStatus,
  implementationCommitFromAudit,
  isAcceptanceCriterionStatus,
  isEvidenceRefKind,
  isVerificationResult,
  sameCommit,
  unverifiedCriteria,
  validateVerificationAnalysis,
  type AcceptanceCriterionResult,
  type EvidenceRef,
  type VerificationAnalysis,
  type VerificationEnvironment,
} from "../lib/verify-analysis.ts";

function makeCriterion(
  overrides: Partial<AcceptanceCriterionResult> = {},
): AcceptanceCriterionResult {
  return buildAcceptanceCriterionResult({
    criterion_id: "AC-001",
    status: "passed",
    evidence_refs: [{ artifact_id: "verification-1" }],
    notes: "verified via run of tests/feature.test.ts",
    ...overrides,
  });
}

function makeEnvironment(
  overrides: Partial<VerificationEnvironment> = {},
): VerificationEnvironment {
  return {
    operating_system: "linux",
    runtime_versions: { node: "v22.20.3", npm: "10.8.2" },
    dependency_lock_hash: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6",
    ...overrides,
  };
}

function buildAnalysis(
  overrides: Partial<VerificationAnalysis> = {},
): VerificationAnalysis {
  return buildVerificationAnalysis({
    commit_sha: "abc1234",
    acceptance_criteria_results: [makeCriterion()],
    commands_run: ["npm run test"],
    environment: makeEnvironment(),
    result: "passed",
    ...overrides,
  });
}

function auditEventFor(
  transitionId: string,
  reason: string,
): AuditEvent {
  return {
    event_id: "evt-1",
    ticket_id: ".scratch/l3sf-v0/issues/08-x.md",
    event_type: "transition",
    transition_id: transitionId,
    from_state: "ready-to-implement",
    to_state: "ready-for-ci",
    actor_type: "orchestrator",
    actor_id: "l3sf-orchestrator",
    operation_id: "op-1",
    reason,
    evidence_refs: [],
    timestamp: "2025-01-01T00:00:00Z",
  };
}

test("VERIFICATION_RESULTS exposes passed | failed | blocked", () => {
  assert.deepEqual([...VERIFICATION_RESULTS].sort(), ["blocked", "failed", "passed"]);
});

test("ACCEPTANCE_CRITERION_STATUSES exposes passed | failed | not_run | blocked", () => {
  assert.deepEqual([...ACCEPTANCE_CRITERION_STATUSES].sort(), [
    "blocked",
    "failed",
    "not_run",
    "passed",
  ]);
});

test("isVerificationResult / isAcceptanceCriterionStatus guard correctly", () => {
  assert.equal(isVerificationResult("passed"), true);
  assert.equal(isVerificationResult("failed"), true);
  assert.equal(isVerificationResult("blocked"), true);
  assert.equal(isVerificationResult("approved"), false);

  assert.equal(isAcceptanceCriterionStatus("not_run"), true);
  assert.equal(isAcceptanceCriterionStatus("blocked"), true);
  assert.equal(isAcceptanceCriterionStatus("skipped"), false);
});

// EvidenceRef `kind` discriminator (UI evidence). `kind` is optional so
// existing envelopes remain valid; when set it must be one of the documented
// values.
test("EvidenceRef kind: EVIDENCE_REF_KINDS lists the six discriminators", () => {
  assert.deepEqual([...EVIDENCE_REF_KINDS].sort(), [
    "artifact",
    "command",
    "console",
    "network",
    "screenshot",
    "trace",
  ]);
});

test("EvidenceRef kind: isEvidenceRefKind guards the discriminator", () => {
  assert.equal(isEvidenceRefKind("screenshot"), true);
  assert.equal(isEvidenceRefKind("trace"), true);
  assert.equal(isEvidenceRefKind("artifact"), true);
  assert.equal(isEvidenceRefKind("video"), false);
  assert.equal(isEvidenceRefKind(undefined), false);
});

test("validateVerificationAnalysis: accepts an evidence_ref with a valid kind", () => {
  const analysis = buildAnalysis({
    result: "passed",
    acceptance_criteria_results: [
      buildAcceptanceCriterionResult({
        criterion_id: "AC-001",
        status: "passed",
        evidence_refs: [{ artifact_id: "verify-ac-001-screenshot", kind: "screenshot" }],
        notes: "matches spec; CLS=0.012",
      }),
    ],
  });
  const r = validateVerificationAnalysis(analysis);
  assert.equal(r.ok, true);
});

test("validateVerificationAnalysis: rejects an evidence_ref with an invalid kind", () => {
  const badRef = { artifact_id: "verify-ac-001", kind: "video" } as unknown as EvidenceRef;
  const analysis = buildAnalysis({
    result: "passed",
    acceptance_criteria_results: [
      buildAcceptanceCriterionResult({
        criterion_id: "AC-001",
        status: "passed",
        evidence_refs: [badRef],
        notes: "should not pass with an invalid kind",
      }),
    ],
  });
  const r = validateVerificationAnalysis(analysis);
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.ok(r.issues.some((i) => i.path === "acceptance_criteria_results"));
  }
});

test("validateVerificationAnalysis: accepts an all-passed analysis", () => {
  const analysis = buildAnalysis();
  const r = validateVerificationAnalysis(analysis);
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.result, analysis);
});

test("validateVerificationAnalysis: accepts a failed analysis with a failed criterion", () => {
  const analysis = buildAnalysis({
    result: "failed",
    acceptance_criteria_results: [makeCriterion({ status: "failed", notes: "AC-003 assertion failed" })],
  });
  const r = validateVerificationAnalysis(analysis);
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.result.result, "failed");
});

test("validateVerificationAnalysis: accepts a blocked analysis with a not_run criterion", () => {
  const analysis = buildAnalysis({
    result: "blocked",
    acceptance_criteria_results: [makeCriterion({ status: "not_run", notes: "could not start the service" })],
  });
  const r = validateVerificationAnalysis(analysis);
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.result.result, "blocked");
});

test("validateVerificationAnalysis: accepts a blocked analysis with a blocked criterion", () => {
  const analysis = buildAnalysis({
    result: "blocked",
    acceptance_criteria_results: [makeCriterion({ status: "blocked", notes: "test service unavailable" })],
  });
  const r = validateVerificationAnalysis(analysis);
  assert.equal(r.ok, true);
});

test("validateVerificationAnalysis: rejects a passed analysis that carries a failed criterion", () => {
  const r = validateVerificationAnalysis(
    buildAnalysis({
      result: "passed",
      acceptance_criteria_results: [makeCriterion({ status: "failed" })],
    }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "acceptance_criteria_results" || i.path === "result"));
});

test("validateVerificationAnalysis: rejects a passed analysis that carries an unverified criterion", () => {
  const r = validateVerificationAnalysis(
    buildAnalysis({
      result: "passed",
      acceptance_criteria_results: [makeCriterion({ status: "not_run" })],
    }),
  );
  assert.equal(r.ok, false);
});

test("validateVerificationAnalysis: rejects a passed analysis with no criteria at all", () => {
  const r = validateVerificationAnalysis(
    buildAnalysis({
      result: "passed",
      acceptance_criteria_results: [],
    }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "acceptance_criteria_results"));
});

test("validateVerificationAnalysis: rejects a failed analysis with no failed criterion", () => {
  const r = validateVerificationAnalysis(
    buildAnalysis({
      result: "failed",
      acceptance_criteria_results: [makeCriterion()],
    }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "acceptance_criteria_results"));
});

test("validateVerificationAnalysis: rejects a blocked analysis that carries a failed criterion (product failures route via failed)", () => {
  const r = validateVerificationAnalysis(
    buildAnalysis({
      result: "blocked",
      acceptance_criteria_results: [
        makeCriterion({ status: "failed" }),
        makeCriterion({ criterion_id: "AC-002", status: "not_run" }),
      ],
    }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "acceptance_criteria_results"));
});

test("validateVerificationAnalysis: rejects a blocked analysis with no unverified criterion", () => {
  const r = validateVerificationAnalysis(
    buildAnalysis({
      result: "blocked",
      acceptance_criteria_results: [makeCriterion()],
    }),
  );
  assert.equal(r.ok, false);
});

test("validateVerificationAnalysis: rejects a non-object payload", () => {
  const r = validateVerificationAnalysis("nope");
  assert.equal(r.ok, false);
});

test("validateVerificationAnalysis: rejects an invalid result", () => {
  const r = validateVerificationAnalysis(
    buildAnalysis({ result: "skipped" as VerificationAnalysis["result"] }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "result"));
});

test("validateVerificationAnalysis: rejects a non-SHA commit_sha", () => {
  const r = validateVerificationAnalysis(buildAnalysis({ commit_sha: "not-a-sha" }));
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "commit_sha"));
});

test("validateVerificationAnalysis: rejects a missing operating_system", () => {
  const r = validateVerificationAnalysis(
    buildAnalysis({ environment: makeEnvironment({ operating_system: "  " }) }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "environment"));
});

test("validateVerificationAnalysis: rejects a non-object runtime_versions", () => {
  const r = validateVerificationAnalysis(
    buildAnalysis({
      environment: makeEnvironment({ runtime_versions: "node@22" as unknown as Record<string, string> }),
    }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "environment"));
});

test("validateVerificationAnalysis: rejects a non-string runtime version value", () => {
  const r = validateVerificationAnalysis(
    buildAnalysis({
      environment: makeEnvironment({ runtime_versions: { node: 22 } as unknown as Record<string, string> }),
    }),
  );
  assert.equal(r.ok, false);
});

test("validateVerificationAnalysis: accepts a null dependency_lock_hash (no lockfile)", () => {
  const r = validateVerificationAnalysis(
    buildAnalysis({ environment: makeEnvironment({ dependency_lock_hash: null }) }),
  );
  assert.equal(r.ok, true);
});

test("validateVerificationAnalysis: rejects an empty-string dependency_lock_hash", () => {
  const r = validateVerificationAnalysis(
    buildAnalysis({ environment: makeEnvironment({ dependency_lock_hash: "" }) }),
  );
  assert.equal(r.ok, false);
});

test("validateVerificationAnalysis: rejects a criterion with an invalid status", () => {
  const r = validateVerificationAnalysis(
    buildAnalysis({
      acceptance_criteria_results: [makeCriterion({ status: "wip" as AcceptanceCriterionResult["status"] })],
    }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "acceptance_criteria_results"));
});

test("validateVerificationAnalysis: rejects a criterion whose evidence_refs is not an array of refs", () => {
  const r = validateVerificationAnalysis(
    buildAnalysis({
      acceptance_criteria_results: [
        makeCriterion({ evidence_refs: "verification-1" as unknown as AcceptanceCriterionResult["evidence_refs"] }),
      ],
    }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "acceptance_criteria_results"));
});

test("validateVerificationAnalysis: rejects a commands_run entry that is not a string", () => {
  const r = validateVerificationAnalysis(
    buildAnalysis({ commands_run: [42] as unknown as string[] }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "commands_run"));
});

test("validateVerificationAnalysis: rejects empty-string notes and commands_run entries", () => {
  const emptyNotes = validateVerificationAnalysis(
    buildAnalysis({
      acceptance_criteria_results: [makeCriterion({ notes: "   " })],
    }),
  );
  assert.equal(emptyNotes.ok, false);
  if (!emptyNotes.ok) {
    assert.ok(emptyNotes.issues.some((i) => i.path === "acceptance_criteria_results"));
  }
  const emptyCommand = validateVerificationAnalysis(
    buildAnalysis({ commands_run: [""] }),
  );
  assert.equal(emptyCommand.ok, false);
  if (!emptyCommand.ok) assert.ok(emptyCommand.issues.some((i) => i.path === "commands_run"));
});

test("sameCommit: equals case-insensitively and accepts an unambiguous prefix", () => {
  assert.equal(sameCommit("abc1234", "abc1234"), true);
  assert.equal(sameCommit("ABC1234", "abc1234"), true);
  assert.equal(
    sameCommit("abc1234", "abc1234deadbeef0123456789abcdef0123456789"),
    true,
  );
  assert.equal(sameCommit("abc1234", "abc1235"), false);
  assert.equal(sameCommit("abcd", "abcd1234"), false);
});

test("formatAcceptanceCriteriaSummary renders each criterion as id=status", () => {
  const summary = formatAcceptanceCriteriaSummary([
    makeCriterion(),
    makeCriterion({ criterion_id: "AC-002", status: "passed" }),
  ]);
  assert.equal(summary, "AC-001=passed, AC-002=passed");
  assert.equal(formatAcceptanceCriteriaSummary([]), "");
});

test("hasCriterionStatus / allCriteriaPassed / failingCriteria / unverifiedCriteria", () => {
  const results = [
    makeCriterion(),
    makeCriterion({ criterion_id: "AC-002", status: "failed" }),
    makeCriterion({ criterion_id: "AC-003", status: "not_run" }),
  ];
  assert.equal(hasCriterionStatus(results, "failed"), true);
  assert.equal(hasCriterionStatus(results, "passed"), true);
  assert.equal(hasCriterionStatus(results, "blocked"), false);
  assert.equal(allCriteriaPassed(results), false);
  assert.equal(allCriteriaPassed([makeCriterion()]), true);
  assert.equal(allCriteriaPassed([]), false);
  assert.deepEqual(failingCriteria(results).map((r) => r.criterion_id), ["AC-002"]);
  assert.deepEqual(unverifiedCriteria(results).map((r) => r.criterion_id), ["AC-003"]);
});

test("formatFailingCriteria lists each failed criterion id with its notes", () => {
  const results = [
    makeCriterion({
      criterion_id: "AC-002",
      status: "failed",
      notes: "the boundary check returns the inverted result",
    }),
    makeCriterion({ criterion_id: "AC-003", status: "passed" }),
  ];
  const formatted = formatFailingCriteria(results);
  assert.match(formatted, /AC-002/);
  assert.match(formatted, /the boundary check returns the inverted result/);
  assert.ok(!formatted.includes("AC-003"));
  assert.equal(formatFailingCriteria([]), "");
});

test("formatUnverifiedCriteria lists blocked/not_run criteria (environment failures)", () => {
  const results = [
    makeCriterion({ criterion_id: "AC-003", status: "not_run", notes: "service could not start" }),
    makeCriterion({ criterion_id: "AC-004", status: "passed" }),
  ];
  const formatted = formatUnverifiedCriteria(results);
  assert.match(formatted, /AC-003/);
  assert.ok(!formatted.includes("AC-004"));
});

test("implementationCommitFromAudit: returns null on an empty or T11-less audit", () => {
  assert.equal(implementationCommitFromAudit([]), null);
  assert.equal(
    implementationCommitFromAudit([auditEventFor("T18", "review: approved")]),
    null,
  );
});

test("implementationCommitFromAudit: extracts the commit from the audit's T11 event", () => {
  const events = [
    auditEventFor("T11", "implemented AC-001 [commit: abcdef0; spec 1.0.0; acceptance criteria 1.1.0]"),
    auditEventFor("T18", "review: approved; commit abcdef0 [review: approved; commit abcdef0; 0 blocking findings]"),
  ];
  assert.equal(implementationCommitFromAudit(events), "abcdef0");
});

test("implementationCommitFromAudit: picks the LAST T11 event (the current commit after re-work)", () => {
  const events = [
    auditEventFor("T11", "implemented AC-001 [commit: ababab0; spec 1.0.0; acceptance criteria 1.1.0]"),
    auditEventFor("T17", "review: changes_requested"),
    auditEventFor("T11", "implemented AC-001 [commit: cdcdcd0; spec 1.0.0; acceptance criteria 1.1.0]"),
  ];
  assert.equal(implementationCommitFromAudit(events), "cdcdcd0");
});

test("implementationCommitFromAudit: ignores T11-shaped text outside the binding bracket", () => {
  const events = [
    auditEventFor(
      "T11",
      "referenced commit: deadbeef in prose [commit: abcdef0; spec 1.0.0; acceptance criteria 1.1.0]",
    ),
  ];
  assert.equal(implementationCommitFromAudit(events), "abcdef0");
});

test("verification_analysis round-trips through validateVerificationAnalysis", () => {
  const analysis = buildAnalysis({
    result: "failed",
    acceptance_criteria_results: [
      makeCriterion({
        criterion_id: "AC-002",
        status: "failed",
        notes: "assertion 'max latency < 200ms' failed at 412ms",
      }),
    ],
    commands_run: ["npm run test", "node bench/verify.mjs"],
  });
  const r = validateVerificationAnalysis(analysis);
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.result, analysis);
});