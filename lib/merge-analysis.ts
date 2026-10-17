// Merge Sub-agent output schema (spec ID #15; ticket 09).
//
// The Merge Sub-agent validates every merge guard against a `ready-to-merge`
// ticket (which only ever lands there through T26, an explicit human merge
// approval), then either performs the merge or reports what stopped it. Its
// outcome is a `MergeAnalysis` block:
//
//   - `result` — `merged` (T28 -> done) or `human_decision_required`
//     (T29 -> awaiting-human-decision),
//   - `source_branch` / `target_branch` — the branches being merged,
//   - `approved_commit_sha` — the commit the human merge approval references;
//     it MUST equal the implementation commit recorded in the ticket's `## Audit`
//     (the last T11 event) — "the Merge Agent may not merge a commit that
//     differs materially from the commit referenced by human approval" (spec
//     ID #15),
//   - `merge_strategy` — `merge | squash | rebase` (the authorized strategy),
//   - `guard_checks[]` — one per-cause check for the eight merge guards,
//   - `conflict_detected` — whether git reported a merge conflict during the
//     attempt,
//   - `merge_record` — the full merge record carried into the T28 audit event's
//     reason (spec ID #15: ticket_id, source_branch, target_branch,
//     approved_commit_sha, merge_commit_sha, merge_strategy, merged_at,
//     verification_artifact_id, review_artifact_id, human_approval_id), or
//     `null` when no merge happened,
//   - `reason` — a human-readable summary.
//
// The Orchestrator feeds this split into its step-9i guard
// (orchestrator-decide.ts) so the routing is deterministic (spec ID #14):
//
//   - `merged`                -> T28 (ready-to-merge -> done), requires every
//                                guard passed and a real merge record,
//   - `human_decision_required` -> T29 (ready-to-merge ->
//                                awaiting-human-decision) when a guard failed
//                                or git reported a merge conflict.
import { isGitSha } from "./implement-analysis.ts";
import type { AuditEvent } from "./audit-log.ts";
import { sameCommit } from "./verify-analysis.ts";

export const MERGE_GUARDS = [
  "target_branch_correct",
  "approved_commit_current",
  "human_merge_approval_valid",
  "review_approval_valid",
  "verification_evidence_valid",
  "no_unresolved_blocking_findings",
  "merge_strategy_authorized",
  "branch_protection_satisfied",
] as const;

export type MergeGuard = (typeof MERGE_GUARDS)[number];

export const MERGE_GUARD_STATUSES = ["passed", "failed"] as const;

export type MergeGuardStatus = (typeof MERGE_GUARD_STATUSES)[number];

// The three authorized merge strategies. `merge` creates a merge commit;
// `squash` condenses the branch into one commit on the target; `rebase`
// replays the branch's commits onto the target tip.
export const MERGE_STRATEGIES = ["merge", "squash", "rebase"] as const;

export type MergeStrategy = (typeof MERGE_STRATEGIES)[number];

export const MERGE_RESULTS = ["merged", "human_decision_required"] as const;

export type MergeResult = (typeof MERGE_RESULTS)[number];

export interface MergeGuardCheck {
  // The guard being checked (one of the eight in MERGE_GUARDS).
  guard: MergeGuard;
  status: MergeGuardStatus;
  // What was checked and the observed value, so a failure is self-describing.
  notes: string;
}

export interface MergeRecord {
  ticket_id: string;
  source_branch: string;
  target_branch: string;
  approved_commit_sha: string;
  merge_commit_sha: string;
  merge_strategy: MergeStrategy;
  merged_at: string;
  verification_artifact_id: string;
  review_artifact_id: string;
  human_approval_id: string;
}

export interface MergeAnalysis {
  // `merged` proposes T28 -> done; `human_decision_required` proposes T29 ->
  // awaiting-human-decision.
  result: MergeResult;
  // The branch the implementation commit lives on.
  source_branch: string;
  // The branch the approved commit is merged into.
  target_branch: string;
  // The commit the human merge approval references (must equal the last T11
  // audit commit — "never merge a materially different commit").
  approved_commit_sha: string;
  // The strategy used (or planned) for the merge; must be authorized.
  merge_strategy: MergeStrategy;
  guard_checks: MergeGuardCheck[];
  // True when git reported a merge conflict during the merge attempt. A
  // conflict with no failed guard still routes to a human (T29).
  conflict_detected: boolean;
  // The full record carried into the T28 audit event. `null` when no merge
  // happened (T29).
  merge_record: MergeRecord | null;
  reason: string;
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export type ValidationResult<T> =
  | { ok: true; result: T }
  | { ok: false; issues: ValidationIssue[] };

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

function isBranchName(v: unknown): v is string {
  return (
    typeof v === "string" &&
    v.trim().length > 0 &&
    !/\s/.test(v) &&
    v !== ".." && v !== "." &&
    !v.startsWith("/") && !v.endsWith("/") &&
    !v.includes("/.")
  );
}

export function isMergeGuard(v: unknown): v is MergeGuard {
  return (MERGE_GUARDS as readonly unknown[]).includes(v);
}

export function isMergeGuardStatus(v: unknown): v is MergeGuardStatus {
  return (MERGE_GUARD_STATUSES as readonly unknown[]).includes(v);
}

export function isMergeStrategy(v: unknown): v is MergeStrategy {
  return (MERGE_STRATEGIES as readonly unknown[]).includes(v);
}

export function isMergeResult(v: unknown): v is MergeResult {
  return (MERGE_RESULTS as readonly unknown[]).includes(v);
}

// Guard helpers backing the step-9i gate and the audit bindings.

// A merge may happen only when all eight guards passed.
export function allGuardsPassed(
  checks: readonly MergeGuardCheck[],
): boolean {
  return (
    isFullGuardSet(checks) &&
    checks.every((c) => c.status === "passed")
  );
}

// The guard set must name every merge guard exactly once so a branch that
// silently skipped a guard cannot be reported all-passed.
export function isFullGuardSet(
  checks: readonly MergeGuardCheck[],
): boolean {
  const seen = new Set(checks.map((c) => c.guard));
  if (seen.size !== checks.length) return false;
  return (MERGE_GUARDS as readonly string[]).every((g) => seen.has(g as MergeGuard));
}

export function failedGuards(
  checks: readonly MergeGuardCheck[],
): MergeGuardCheck[] {
  return checks.filter((c) => c.status === "failed");
}

// Compact per-guard outcome summary, e.g.
// `target_branch_correct=passed, approved_commit_current=passed, ...`. The T28
// audit binding embeds it so `## Audit` carries the guard verdicts.
export function formatGuardsSummary(
  checks: readonly MergeGuardCheck[],
): string {
  return checks.map((c) => `${c.guard}=${c.status}`).join(", ");
}

// Formats the failed guards for the T29 audit event's reason so a merge that
// does not happen is self-describing — "reason recorded" (ticket 09 item 13).
export function formatFailedGuards(
  checks: readonly MergeGuardCheck[],
): string {
  return failedGuards(checks)
    .map((c) => `${c.guard} (${c.notes})`)
    .join("; ");
}

function isMergeGuardCheck(v: unknown): v is MergeGuardCheck {
  if (!isObject(v)) return false;
  if (!isMergeGuard(v["guard"])) return false;
  if (!isMergeGuardStatus(v["status"])) return false;
  if (!isNonEmptyString(v["notes"])) return false;
  return true;
}

function isMergeRecord(v: unknown): v is MergeRecord {
  if (!isObject(v)) return false;
  if (!isNonEmptyString(v["ticket_id"])) return false;
  if (!isNonEmptyString(v["source_branch"])) return false;
  if (!isNonEmptyString(v["target_branch"])) return false;
  if (!isGitSha(v["approved_commit_sha"])) return false;
  if (!isGitSha(v["merge_commit_sha"])) return false;
  if (!isMergeStrategy(v["merge_strategy"])) return false;
  if (!isNonEmptyString(v["merged_at"])) return false;
  if (!isNonEmptyString(v["verification_artifact_id"])) return false;
  if (!isNonEmptyString(v["review_artifact_id"])) return false;
  if (!isNonEmptyString(v["human_approval_id"])) return false;
  return true;
}

export function validateMergeAnalysis(
  input: unknown,
): ValidationResult<MergeAnalysis> {
  const issues: ValidationIssue[] = [];

  if (!isObject(input)) {
    return {
      ok: false,
      issues: [{ path: "$", message: "merge_analysis must be an object" }],
    };
  }

  if (!isMergeResult(input["result"])) {
    issues.push({
      path: "result",
      message: `must be one of: ${MERGE_RESULTS.join(", ")}`,
    });
  }

  if (!isBranchName(input["source_branch"])) {
    issues.push({
      path: "source_branch",
      message: "must be a non-empty branch name (no whitespace, no leading/trailing slash)",
    });
  }

  if (!isBranchName(input["target_branch"])) {
    issues.push({
      path: "target_branch",
      message: "must be a non-empty branch name (no whitespace, no leading/trailing slash)",
    });
  }

  if (!isGitSha(input["approved_commit_sha"])) {
    issues.push({
      path: "approved_commit_sha",
      message: "must be a git commit SHA (7-40 hex characters)",
    });
  }

  if (!isMergeStrategy(input["merge_strategy"])) {
    issues.push({
      path: "merge_strategy",
      message: `must be one of (the authorized strategies): ${MERGE_STRATEGIES.join(", ")}`,
    });
  }

  if (!Array.isArray(input["guard_checks"])) {
    issues.push({ path: "guard_checks", message: "must be an array" });
  } else if (!input["guard_checks"].every(isMergeGuardCheck)) {
    issues.push({
      path: "guard_checks",
      message:
        "each entry must have guard (one of the eight merge guards), status (passed | failed), and notes (non-empty string)",
    });
  }

  if (typeof input["conflict_detected"] !== "boolean") {
    issues.push({
      path: "conflict_detected",
      message: "must be a boolean",
    });
  }

  if (input["merge_record"] !== null && !isMergeRecord(input["merge_record"])) {
    issues.push({
      path: "merge_record",
      message:
        "when present must carry ticket_id, source_branch, target_branch, " +
        "approved_commit_sha (SHA), merge_commit_sha (SHA), merge_strategy " +
        "(merge | squash | rebase), merged_at (timestamp), verification_artifact_id, " +
        "review_artifact_id, and human_approval_id — all non-empty; and must be null when no merge happened",
    });
  }

  if (!isNonEmptyString(input["reason"])) {
    issues.push({
      path: "reason",
      message: "must be a non-empty string",
    });
  }

  const checks = Array.isArray(input["guard_checks"])
    ? (input["guard_checks"] as MergeGuardCheck[])
    : [];
  const result = input["result"] as MergeResult | undefined;
  const record = isMergeRecord(input["merge_record"])
    ? (input["merge_record"] as unknown as MergeRecord)
    : null;

  // Cross-field consistency (ticket 09): a merge requires every guard passed
  // and a real record; a stop requires a guard failure or a conflict and no
  // record.
  if (result === "merged") {
    if (!isFullGuardSet(checks)) {
      issues.push({
        path: "guard_checks",
        message:
          "must cover all eight merge guards exactly once when result is 'merged' " +
          "(a merge may not silently skip a guard)",
      });
    }
    if (!allGuardsPassed(checks)) {
      issues.push({
        path: "guard_checks",
        message:
          "every guard must be 'passed' when result is 'merged' " +
          "(a merge may proceed only when all merge guards validate)",
      });
    }
    if (input["conflict_detected"] === true) {
      issues.push({
        path: "conflict_detected",
        message:
          "must be false when result is 'merged' (a conflict stops the merge and asks for a human)",
      });
    }
    if (!isMergeRecord(input["merge_record"])) {
      issues.push({
        path: "merge_record",
        message:
          "must record the merge when result is 'merged' (a successful merge appends a merge_record)",
      });
    }
    if (record !== null) {
      if (record.source_branch !== input["source_branch"]) {
        issues.push({
          path: "merge_record.source_branch",
          message: "must match merge_analysis.source_branch",
        });
      }
      if (record.target_branch !== input["target_branch"]) {
        issues.push({
          path: "merge_record.target_branch",
          message: "must match merge_analysis.target_branch",
        });
      }
      if (!sameCommit(record.approved_commit_sha, String(input["approved_commit_sha"]))) {
        issues.push({
          path: "merge_record.approved_commit_sha",
          message: "must match merge_analysis.approved_commit_sha",
        });
      }
      if (record.merge_strategy !== input["merge_strategy"]) {
        issues.push({
          path: "merge_record.merge_strategy",
          message: "must match merge_analysis.merge_strategy",
        });
      }
    }
  }

  if (result === "human_decision_required") {
    if (
      input["conflict_detected"] !== true &&
      failedGuards(checks).length === 0
    ) {
      issues.push({
        path: "guard_checks",
        message:
          "must contain at least one 'failed' guard when result is 'human_decision_required' " +
          "and no merge conflict was detected (a stop is grounded in a failed guard or a conflict)",
      });
    }
    if (input["merge_record"] !== null) {
      issues.push({
        path: "merge_record",
        message:
          "must be null when result is 'human_decision_required' (no merge happened)",
      });
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    result: {
      result: input["result"] as MergeResult,
      source_branch: input["source_branch"] as string,
      target_branch: input["target_branch"] as string,
      approved_commit_sha: input["approved_commit_sha"] as string,
      merge_strategy: input["merge_strategy"] as MergeStrategy,
      guard_checks: input["guard_checks"] as MergeGuardCheck[],
      conflict_detected: input["conflict_detected"] as boolean,
      merge_record: record,
      reason: input["reason"] as string,
    },
  };
}

// --- Audit-trail helpers backing the step-9i reference checks ---

// The evidence artifact the most recent `transition_id` event binds — the
// first entry of its `evidence_refs`. Returns null when the audit trail has no
// such event or the event has no evidence refs.
function evidenceArtifactFromAudit(
  auditEvents: readonly AuditEvent[],
  transitionId: string,
): string | null {
  const event = [...auditEvents]
    .reverse()
    .find((e) => e.event_type === "transition" && e.transition_id === transitionId);
  if (event === undefined) return null;
  const first = event.evidence_refs[0];
  if (first === undefined) return null;
  return first.artifact_id;
}

// The last T18 (ready-for-review -> ready-for-verify, review approved) event's
// review artifact. `null` when the audit trail has no approved review — the
// merge gate rejects a merge whose review approval is not on the ticket.
export function reviewApprovalFromAudit(
  auditEvents: readonly AuditEvent[],
): string | null {
  return evidenceArtifactFromAudit(auditEvents, "T18");
}

// The last T20 (ready-for-verify -> awaiting-human-decision, verification
// passed) event's verification artifact, ELSE — rerun ticket 09 — the last
// T23 event's verification artifact when a T26 (human merge approval)
// event follows it. Rationale: a verification that honestly reports
// `result: blocked` (scoped not_run criteria) routes T23, and the human
// approving merge (T26) accepts that verification; the human-approved
// route is mergeable evidence, not `verification-unknown`.
export function verificationPassFromAudit(
  auditEvents: readonly AuditEvent[],
): string | null {
  const passed = evidenceArtifactFromAudit(auditEvents, "T20");
  if (passed !== null) return passed;
  const events = [...auditEvents];
  const lastT23Index = events
    .map((e, i) => (e.event_type === "transition" && e.transition_id === "T23" ? i : -1))
    .reduce((acc, i) => (i > acc ? i : acc), -1);
  if (lastT23Index === -1) return null;
  const approvalAfterT23 = events
    .slice(lastT23Index + 1)
    .some((e) => e.event_type === "transition" && e.transition_id === "T26");
  if (!approvalAfterT23) return null;
  const first = events[lastT23Index]?.evidence_refs[0];
  return first === undefined ? null : first.artifact_id;
}

// The last T26 (awaiting-human-decision -> ready-to-merge, human merge
// approval) event's approval artifact. `null` when the audit trail has no
// explicit human merge approval.
export function mergeApprovalFromAudit(
  auditEvents: readonly AuditEvent[],
): string | null {
  return evidenceArtifactFromAudit(auditEvents, "T26");
}

// --- Builders (test fixtures and the Merge Sub-agent) ---

export interface BuildMergeGuardCheckInput {
  guard: MergeGuard;
  status: MergeGuardStatus;
  notes: string;
}

export function buildMergeGuardCheck(
  input: BuildMergeGuardCheckInput,
): MergeGuardCheck {
  return {
    guard: input.guard,
    status: input.status,
    notes: input.notes,
  };
}

export interface BuildMergeRecordInput {
  ticket_id: string;
  source_branch: string;
  target_branch: string;
  approved_commit_sha: string;
  merge_commit_sha: string;
  merge_strategy: MergeStrategy;
  merged_at: string;
  verification_artifact_id: string;
  review_artifact_id: string;
  human_approval_id: string;
}

export function buildMergeRecord(
  input: BuildMergeRecordInput,
): MergeRecord {
  return {
    ticket_id: input.ticket_id,
    source_branch: input.source_branch,
    target_branch: input.target_branch,
    approved_commit_sha: input.approved_commit_sha,
    merge_commit_sha: input.merge_commit_sha,
    merge_strategy: input.merge_strategy,
    merged_at: input.merged_at,
    verification_artifact_id: input.verification_artifact_id,
    review_artifact_id: input.review_artifact_id,
    human_approval_id: input.human_approval_id,
  };
}

export interface BuildMergeAnalysisInput {
  result: MergeResult;
  source_branch: string;
  target_branch: string;
  approved_commit_sha: string;
  merge_strategy: MergeStrategy;
  guard_checks?: readonly MergeGuardCheck[];
  conflict_detected?: boolean;
  merge_record?: MergeRecord | null;
  reason: string;
}

export function buildMergeAnalysis(
  input: BuildMergeAnalysisInput,
): MergeAnalysis {
  return {
    result: input.result,
    source_branch: input.source_branch,
    target_branch: input.target_branch,
    approved_commit_sha: input.approved_commit_sha,
    merge_strategy: input.merge_strategy,
    guard_checks: [...(input.guard_checks ?? [])],
    conflict_detected: input.conflict_detected ?? false,
    merge_record: input.merge_record ?? null,
    reason: input.reason,
  };
}