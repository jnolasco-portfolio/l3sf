import { test } from "node:test";
import assert from "node:assert/strict";

import type { AuditEvent } from "../lib/audit-log.ts";
import {
  MERGE_GUARDS,
  MERGE_GUARD_STATUSES,
  MERGE_RESULTS,
  MERGE_STRATEGIES,
  allGuardsPassed,
  buildMergeAnalysis,
  buildMergeGuardCheck,
  buildMergeRecord,
  failedGuards,
  formatFailedGuards,
  formatGuardsSummary,
  isFullGuardSet,
  isMergeGuard,
  isMergeGuardStatus,
  isMergeResult,
  isMergeStrategy,
  mergeApprovalFromAudit,
  reviewApprovalFromAudit,
  validateMergeAnalysis,
  verificationPassFromAudit,
  type MergeAnalysis,
  type MergeGuardCheck,
  type MergeRecord,
} from "../lib/merge-analysis.ts";

function passingGuard(guard: MergeGuardCheck["guard"]): MergeGuardCheck {
  return buildMergeGuardCheck({
    guard,
    status: "passed",
    notes: `observed ${guard}`,
  });
}

// The full eight-guard set, all passed — the only shape a `merged` analysis
// accepts.
function allPassingGuards(): MergeGuardCheck[] {
  return MERGE_GUARDS.map(passingGuard);
}

const TICKET_ID = ".scratch/l3sf-v0/issues/09-merge-sub-agent.md";

function makeRecord(
  overrides: Partial<MergeRecord> = {},
): MergeRecord {
  return buildMergeRecord({
    ticket_id: TICKET_ID,
    source_branch: "feat/09-merge",
    target_branch: "main",
    approved_commit_sha: "abc1234",
    merge_commit_sha: "deadbeef",
    merge_strategy: "merge",
    merged_at: "2025-01-01T00:00:02Z",
    verification_artifact_id: "verification-1",
    review_artifact_id: "review-1",
    human_approval_id: "approval-1",
    ...overrides,
  });
}

function buildAnalysis(
  overrides: Partial<MergeAnalysis> = {},
): MergeAnalysis {
  return buildMergeAnalysis({
    result: "merged",
    source_branch: "feat/09-merge",
    target_branch: "main",
    approved_commit_sha: "abc1234",
    merge_strategy: "merge",
    guard_checks: allPassingGuards(),
    conflict_detected: false,
    merge_record: makeRecord(),
    reason: "all merge guards validated; merged feat/09-merge into main",
    ...overrides,
  });
}

function auditEventFor(
  transitionId: string,
  evidenceArtifactId: string | null,
  eventId = `evt-${transitionId}`,
): AuditEvent {
  return {
    event_id: eventId,
    ticket_id: TICKET_ID,
    event_type: "transition",
    transition_id: transitionId,
    from_state: "ready-to-merge",
    to_state: "done",
    actor_type: "orchestrator",
    actor_id: "l3sf-orchestrator",
    operation_id: `op-${transitionId}`,
    reason: `${transitionId}`,
    evidence_refs:
      evidenceArtifactId === null
        ? []
        : [{ artifact_id: evidenceArtifactId }],
    timestamp: "2025-01-01T00:00:00Z",
  };
}

test("MERGE_GUARDS names the eight merge guards", () => {
  assert.deepEqual([...MERGE_GUARDS], [
    "target_branch_correct",
    "approved_commit_current",
    "human_merge_approval_valid",
    "review_approval_valid",
    "verification_evidence_valid",
    "no_unresolved_blocking_findings",
    "merge_strategy_authorized",
    "branch_protection_satisfied",
  ]);
});

test("MERGE_GUARD_STATUSES exposes passed | failed", () => {
  assert.deepEqual([...MERGE_GUARD_STATUSES].sort(), ["failed", "passed"]);
});

test("MERGE_STRATEGIES exposes merge | squash | rebase", () => {
  assert.deepEqual([...MERGE_STRATEGIES].sort(), ["merge", "rebase", "squash"]);
});

test("MERGE_RESULTS exposes merged | human_decision_required", () => {
  assert.deepEqual([...MERGE_RESULTS].sort(), [
    "human_decision_required",
    "merged",
  ]);
});

test("isMergeGuard / isMergeGuardStatus / isMergeStrategy / isMergeResult guard correctly", () => {
  assert.equal(isMergeGuard("target_branch_correct"), true);
  assert.equal(isMergeGuard("target_branch"), false);
  assert.equal(isMergeGuardStatus("passed"), true);
  assert.equal(isMergeGuardStatus("blocked"), false);
  assert.equal(isMergeStrategy("squash"), true);
  assert.equal(isMergeStrategy("cherry-pick"), false);
  assert.equal(isMergeResult("merged"), true);
  assert.equal(isMergeResult("approved"), false);
});

test("validateMergeAnalysis: accepts a merged analysis with every guard passed", () => {
  const analysis = buildAnalysis();
  const r = validateMergeAnalysis(analysis);
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.result, analysis);
});

test("validateMergeAnalysis: accepts a squash-strategy merged analysis", () => {
  const analysis = buildAnalysis({
    merge_strategy: "squash",
    merge_record: makeRecord({ merge_strategy: "squash" }),
  });
  const r = validateMergeAnalysis(analysis);
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.result.merge_strategy, "squash");
});

test("validateMergeAnalysis: accepts a human_decision_required analysis grounded in a failed guard", () => {
  const failed: MergeGuardCheck[] = [
    failingGuard("merge_strategy_authorized", "target main is protected from rebase merges"),
    ...MERGE_GUARDS.filter((g) => g !== "merge_strategy_authorized").map(passingGuard),
  ];
  const analysis = buildAnalysis({
    result: "human_decision_required",
    guard_checks: failed,
    conflict_detected: false,
    merge_record: null,
    reason: "guard failure: the rebase strategy is not authorized for the protected target",
  });
  const r = validateMergeAnalysis(analysis);
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.result.result, "human_decision_required");
});

function failingGuard(
  guard: MergeGuardCheck["guard"],
  notes: string,
): MergeGuardCheck {
  return buildMergeGuardCheck({ guard, status: "failed", notes });
}

test("validateMergeAnalysis: accepts a human_decision_required analysis grounded in a merge conflict", () => {
  const analysis = buildAnalysis({
    result: "human_decision_required",
    guard_checks: allPassingGuards(),
    conflict_detected: true,
    merge_record: null,
    reason: "merge conflict in src/feature.ts; needs a human decision",
  });
  const r = validateMergeAnalysis(analysis);
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.result.conflict_detected, true);
});

test("validateMergeAnalysis: rejects a bad result", () => {
  const r = validateMergeAnalysis(buildAnalysis({ result: "approved" as never }));
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "result"));
});

test("validateMergeAnalysis: rejects bad source/target branch names", () => {
  for (const bad of ["", "with space", "/leading", "trailing/", "a//b"]) {
    const r = validateMergeAnalysis(buildAnalysis({ source_branch: bad }));
    assert.equal(r.ok, false, `source_branch '${bad}' should be rejected`);
  }
  const r = validateMergeAnalysis(buildAnalysis({ target_branch: "" }));
  assert.equal(r.ok, false);
});

test("validateMergeAnalysis: rejects a non-SHA approved_commit_sha", () => {
  const r = validateMergeAnalysis(buildAnalysis({ approved_commit_sha: "not-a-sha" }));
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "approved_commit_sha"));
});

test("validateMergeAnalysis: rejects an unauthorized merge strategy", () => {
  const r = validateMergeAnalysis(buildAnalysis({ merge_strategy: "fast-forward" as never }));
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "merge_strategy"));
});

test("validateMergeAnalysis: rejects guard_checks that are not an array", () => {
  const r = validateMergeAnalysis(buildAnalysis({ guard_checks: undefined as never }));
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "guard_checks"));
});

test("validateMergeAnalysis: rejects a guard check with an unknown guard or empty notes", () => {
  const badGuard = buildAnalysis({
    guard_checks: [buildMergeGuardCheck({ guard: "missing" as never, status: "passed", notes: "x" })],
  });
  let r = validateMergeAnalysis(badGuard);
  assert.equal(r.ok, false);

  const emptyNotes = buildAnalysis({
    guard_checks: [buildMergeGuardCheck({ guard: "target_branch_correct", status: "passed", notes: "" })],
  });
  r = validateMergeAnalysis(emptyNotes);
  assert.equal(r.ok, false);
});

test("validateMergeAnalysis: rejects a merged analysis that skips a guard", () => {
  const partial = MERGE_GUARDS.filter((g) => g !== "no_unresolved_blocking_findings").map(passingGuard);
  const r = validateMergeAnalysis(buildAnalysis({ guard_checks: partial }));
  assert.equal(r.ok, false);
});

test("validateMergeAnalysis: rejects a merged analysis with a failed guard", () => {
  const guards = allPassingGuards().map((c) =>
    c.guard === "target_branch_correct"
      ? failingGuard(c.guard, "target branch is wrong")
      : c,
  );
  const r = validateMergeAnalysis(buildAnalysis({ guard_checks: guards }));
  assert.equal(r.ok, false);
  if (!r.ok)
    assert.ok(r.issues.some((i) => i.path === "guard_checks"));
});

test("validateMergeAnalysis: rejects a merged analysis that reports a conflict", () => {
  const r = validateMergeAnalysis(buildAnalysis({ conflict_detected: true }));
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "conflict_detected"));
});

test("validateMergeAnalysis: rejects a merged analysis without a merge_record", () => {
  const r = validateMergeAnalysis(buildAnalysis({ merge_record: null }));
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "merge_record"));
});

test("validateMergeAnalysis: rejects a merge_record that mismatches the analysis", () => {
  const mismatchedTarget = buildAnalysis({ merge_record: makeRecord({ target_branch: "develop" }) });
  let r = validateMergeAnalysis(mismatchedTarget);
  assert.equal(r.ok, false);
  if (!r.ok)
    assert.ok(r.issues.some((i) => i.path === "merge_record.target_branch"));

  const mismatchedCommit = buildAnalysis({
    merge_record: makeRecord({ approved_commit_sha: "deadbeef" }),
  });
  r = validateMergeAnalysis(mismatchedCommit);
  assert.equal(r.ok, false);
  if (!r.ok)
    assert.ok(r.issues.some((i) => i.path === "merge_record.approved_commit_sha"));

  const mismatchedStrategy = buildAnalysis({
    merge_strategy: "squash",
    merge_record: makeRecord({ merge_strategy: "merge" }),
  });
  r = validateMergeAnalysis(mismatchedStrategy);
  assert.equal(r.ok, false);
  if (!r.ok)
    assert.ok(r.issues.some((i) => i.path === "merge_record.merge_strategy"));
});

test("validateMergeAnalysis: rejects a merge_record with a non-SHA merge_commit_sha", () => {
  const r = validateMergeAnalysis(
    buildAnalysis({ merge_record: makeRecord({ merge_commit_sha: "not-a-sha" }) }),
  );
  assert.equal(r.ok, false);
  if (!r.ok)
    assert.ok(r.issues.some((i) => i.path === "merge_record"));
});

test("validateMergeAnalysis: rejects a human_decision_required analysis that carries a merge_record", () => {
  const r = validateMergeAnalysis(
    buildAnalysis({
      result: "human_decision_required",
      conflict_detected: true,
      guard_checks: allPassingGuards(),
      merge_record: makeRecord(),
      reason: "unexpected record",
    }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "merge_record"));
});

test("validateMergeAnalysis: rejects a human_decision_required analysis grounded in neither a failed guard nor a conflict", () => {
  const r = validateMergeAnalysis(
    buildAnalysis({
      result: "human_decision_required",
      guard_checks: allPassingGuards(),
      conflict_detected: false,
      merge_record: null,
      reason: "stopped for no recorded reason",
    }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "guard_checks"));
});

test("validateMergeAnalysis: rejects an empty reason", () => {
  const r = validateMergeAnalysis(buildAnalysis({ reason: "" }));
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.issues.some((i) => i.path === "reason"));
});

test("allGuardsPassed requires the full eight-guard set all passed", () => {
  assert.equal(allGuardsPassed(allPassingGuards()), true);
  const oneFailed = allPassingGuards().map((c) =>
    c.guard === "review_approval_valid" ? failingGuard(c.guard, "no T18 in ## Audit") : c,
  );
  assert.equal(allGuardsPassed(oneFailed), false);
  assert.equal(allGuardsPassed(allPassingGuards().slice(0, 7)), false);
  assert.equal(allGuardsPassed([]), false);
});

test("isFullGuardSet rejects duplicate or incomplete guard sets", () => {
  const dup = [...allPassingGuards(), passingGuard("target_branch_correct")];
  assert.equal(isFullGuardSet(dup), false);
  assert.equal(isFullGuardSet(allPassingGuards()), true);
});

test("failedGuards / formatFailedGuards name exactly the failed guards", () => {
  const guards = allPassingGuards().map((c) =>
    c.guard === "branch_protection_satisfied"
      ? failingGuard(c.guard, "target requires a linear history")
      : c,
  );
  const failed = failedGuards(guards);
  assert.equal(failed.length, 1);
  assert.equal(failed[0]?.guard, "branch_protection_satisfied");
  const formatted = formatFailedGuards(guards);
  assert.match(formatted, /branch_protection_satisfied/);
  assert.doesNotMatch(formatted, /target_branch_correct/);
});

test("formatGuardsSummary renders guard=status pairs for all guards", () => {
  const summary = formatGuardsSummary(allPassingGuards());
  assert.match(summary, /target_branch_correct=passed/);
  assert.match(summary, /branch_protection_satisfied=passed/);
  const count = summary.split(", ").length;
  assert.equal(count, MERGE_GUARDS.length);
});

test("reviewApprovalFromAudit reads the last T18 event's evidence artifact", () => {
  const events = [
    auditEventFor("T18", "review-1", "evt-review-1"),
    auditEventFor("T17", "review-0", "evt-review-0"),
    auditEventFor("T18", "review-2", "evt-review-2"),
  ];
  assert.equal(reviewApprovalFromAudit(events), "review-2");
});

test("reviewApprovalFromAudit returns null when there is no T18", () => {
  assert.equal(reviewApprovalFromAudit([]), null);
  assert.equal(reviewApprovalFromAudit([auditEventFor("T17", "review-0")]), null);
});

test("verificationPassFromAudit reads the last T20 event's evidence artifact", () => {
  const events = [
    auditEventFor("T20", "verification-1", "evt-ver-1"),
    auditEventFor("T21", "verification-0", "evt-ver-0"),
    auditEventFor("T20", "verification-3", "evt-ver-3"),
  ];
  assert.equal(verificationPassFromAudit(events), "verification-3");
});

test("verificationPassFromAudit returns null when there is no passing verification", () => {
  assert.equal(verificationPassFromAudit([]), null);
  assert.equal(
    verificationPassFromAudit([auditEventFor("T21", "verification-0")]),
    null,
  );
});

// Ticket 09 (rerun bug 09): an honestly `blocked` verification (scoped
// not_run criteria) routes via T23, and the human merge approval records
// T26 after it. The merge gate must resolve the verification evidence from
// that T23 event instead of dead-ending at `verification-unknown`.
test("verificationPassFromAudit falls back to the last T23 event when a T26 approval follows it", () => {
  const events = [
    auditEventFor("T11", "commit-1"),
    auditEventFor("T18", "review-1"),
    auditEventFor("T23", "verification-9", "evt-t23"),
    auditEventFor("T26", "approval-1"),
  ];
  assert.equal(verificationPassFromAudit(events), "verification-9");
});

test("verificationPassFromAudit does not fall back to a T23 without a subsequent T26", () => {
  const events = [
    auditEventFor("T23", "verification-9"),
    auditEventFor("T31", "stray"),
  ];
  assert.equal(verificationPassFromAudit(events), null);
});

test("verificationPassFromAudit ignores a T23 that precedes the last T20", () => {
  // A T20 later in the trail still wins outright.
  const events = [
    auditEventFor("T23", "verification-9"),
    auditEventFor("T20", "verification-1"),
    auditEventFor("T26", "approval-1"),
  ];
  assert.equal(verificationPassFromAudit(events), "verification-1");
});

test("mergeApprovalFromAudit reads the last T26 event's evidence artifact", () => {
  const events = [
    auditEventFor("T26", "approval-1", "evt-app-1"),
    auditEventFor("T25", "approval-0", "evt-app-0"),
    auditEventFor("T26", "approval-2", "evt-app-2"),
  ];
  assert.equal(mergeApprovalFromAudit(events), "approval-2");
});

test("mergeApprovalFromAudit returns null when there is no T26", () => {
  assert.equal(mergeApprovalFromAudit([]), null);
  assert.equal(mergeApprovalFromAudit([auditEventFor("T27", "approval-0")]), null);
});

test("audit helpers ignore events with no evidence refs", () => {
  const bare = auditEventFor("T26", null);
  assert.equal(mergeApprovalFromAudit([bare]), null);
});