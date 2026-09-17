// Review Sub-agent output schema (spec ID #12, #23; ticket 07).
//
// The Review Sub-agent evaluates the implementation diff against the twelve
// dimensions of the review rubric and reports its verdict as a `ReviewAnalysis`
// block: a `result` (`approved` | `changes_requested` |
// `human_decision_required`), the SHA of the commit under review, a `reason`,
// and a `findings[]` array of `ReviewFinding` records.
//
// The schema encodes the review contract (spec ID #23): a review may approve
// only when no blocking findings remain, and a change request must be grounded
// in at least one blocking finding. The Orchestrator feeds this split into its
// step-9g guard (orchestrator-decide.ts) so the routing is deterministic:
//
//   - `approved`              -> T18 (ready-for-review -> ready-for-verify),
//                                requires zero blocking findings.
//   - `changes_requested`     -> T17 (ready-for-review -> ready-to-implement),
//                                requires at least one blocking finding, listed
//                                in the audit event's reason.
//   - `human_decision_required` -> T19 (ready-for-review ->
//                                awaiting-human-decision), requires findings
//                                that need human judgment but no blocking
//                                finding (blocking findings route via T17).
import { isGitSha } from "./implement-analysis.ts";

export const REVIEW_SEVERITIES = [
  "blocking",
  "non_blocking",
  "informational",
] as const;

export type ReviewSeverity = (typeof REVIEW_SEVERITIES)[number];

export const REVIEW_RESULTS = [
  "approved",
  "changes_requested",
  "human_decision_required",
] as const;

export type ReviewResult = (typeof REVIEW_RESULTS)[number];

// The twelve review dimensions (spec ID #12). Each finding is tagged with the
// single dimension it falls under so the rubric coverage is machine-inspectable
// (mirrors how `refine_analysis.elements` makes template coverage auditable).
export const REVIEW_DIMENSIONS = [
  "correctness",
  "scope compliance",
  "maintainability",
  "design quality",
  "security",
  "data safety",
  "performance",
  "test quality",
  "migration safety",
  "documentation",
  "adr compliance",
  "observability and operability",
] as const;

export type ReviewDimension = (typeof REVIEW_DIMENSIONS)[number];

export interface ReviewFinding {
  finding_id: string;
  dimension: ReviewDimension;
  severity: ReviewSeverity;
  file: string;
  location: string;
  description: string;
  impact: string;
  recommendation: string;
}

export interface ReviewAnalysis {
  // The Review Sub-agent's verdict: `approved` (T18), `changes_requested`
  // (T17), or `human_decision_required` (T19).
  result: ReviewResult;
  // SHA of the implementation commit this review evaluated; must match the
  // commit the Implement Sub-agent landed (T11) so the review is pinned to a
  // single, real reference.
  reviewed_commit_sha: string;
  findings: ReviewFinding[];
  // Human-readable summary of the review: what was evaluated and why this
  // verdict. For a change request this is the source of the "listed in
  // ## Audit" findings — the Orchestrator binds the blocking findings into the
  // audit event's reason.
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

export function isReviewSeverity(v: unknown): v is ReviewSeverity {
  return (REVIEW_SEVERITIES as readonly unknown[]).includes(v);
}

export function isReviewResult(v: unknown): v is ReviewResult {
  return (REVIEW_RESULTS as readonly unknown[]).includes(v);
}

export function isReviewDimension(v: unknown): v is ReviewDimension {
  return (REVIEW_DIMENSIONS as readonly unknown[]).includes(v);
}

export function blockingFindings(
  findings: readonly ReviewFinding[],
): ReviewFinding[] {
  return findings.filter((f) => f.severity === "blocking");
}

export function hasBlockingFindings(
  findings: readonly ReviewFinding[],
): boolean {
  return blockingFindings(findings).length > 0;
}

// Formats the blocking findings for the audit event's reason so a T17 rejection
// is self-describing: each blocking finding is listed with its id, dimension,
// file, and description ("listed in ## Audit" — ticket 07 item 8).
export function formatBlockingFindings(
  findings: readonly ReviewFinding[],
): string {
  return blockingFindings(findings)
    .map(
      (f) =>
        `${f.finding_id} [${f.dimension}] ${f.file}:${f.location} — ${f.description}`,
    )
    .join("; ");
}

function isReviewFinding(v: unknown): v is ReviewFinding {
  if (!isObject(v)) return false;
  if (!isNonEmptyString(v["finding_id"])) return false;
  if (!isReviewDimension(v["dimension"])) return false;
  if (!isReviewSeverity(v["severity"])) return false;
  if (!isNonEmptyString(v["file"])) return false;
  if (!isNonEmptyString(v["location"])) return false;
  if (!isNonEmptyString(v["description"])) return false;
  if (!isNonEmptyString(v["impact"])) return false;
  if (!isNonEmptyString(v["recommendation"])) return false;
  return true;
}

export function validateReviewAnalysis(
  input: unknown,
): ValidationResult<ReviewAnalysis> {
  const issues: ValidationIssue[] = [];

  if (!isObject(input)) {
    return {
      ok: false,
      issues: [{ path: "$", message: "review_analysis must be an object" }],
    };
  }

  if (!isReviewResult(input["result"])) {
    issues.push({
      path: "result",
      message: `must be one of: ${REVIEW_RESULTS.join(", ")}`,
    });
  }

  if (!isGitSha(input["reviewed_commit_sha"])) {
    issues.push({
      path: "reviewed_commit_sha",
      message: "must be a git commit SHA (7-40 hex characters)",
    });
  }

  if (!Array.isArray(input["findings"])) {
    issues.push({ path: "findings", message: "must be an array" });
  } else if (!input["findings"].every(isReviewFinding)) {
    issues.push({
      path: "findings",
      message:
        "each finding must have finding_id, dimension (one of the review dimensions), " +
        "severity (blocking | non_blocking | informational), file, location, " +
        "description, impact, and recommendation — all non-empty strings",
    });
  }

  if (!isNonEmptyString(input["reason"])) {
    issues.push({
      path: "reason",
      message: "must be a non-empty string",
    });
  }

  // Cross-field consistency: the verdict must match the severity mix (spec
  // ID #23 — a review may approve only when no blocking findings remain, and a
  // change request is grounded in blocking findings).
  const findings = Array.isArray(input["findings"])
    ? (input["findings"] as ReviewFinding[])
    : [];
  const result = input["result"] as ReviewResult | undefined;

  if (result === "approved" && hasBlockingFindings(findings)) {
    issues.push({
      path: "findings",
      message:
        "must contain no blocking findings when result is 'approved' (a review may approve only when no blocking findings remain)",
    });
  }
  if (result === "changes_requested" && !hasBlockingFindings(findings)) {
    issues.push({
      path: "findings",
      message:
        "must contain at least one blocking finding when result is 'changes_requested'",
    });
  }
  if (
    result === "human_decision_required" &&
    hasBlockingFindings(findings)
  ) {
    issues.push({
      path: "findings",
      message:
        "must contain no blocking findings when result is 'human_decision_required' " +
        "(blocking findings route back to implementation via T17, not to a human)",
    });
  }
  if (
    result === "human_decision_required" &&
    findings.length === 0
  ) {
    issues.push({
      path: "findings",
      message:
        "must contain at least one finding when result is 'human_decision_required' " +
        "so the human decision is grounded in the review findings",
    });
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    result: {
      result: input["result"] as ReviewResult,
      reviewed_commit_sha: input["reviewed_commit_sha"] as string,
      findings: input["findings"] as ReviewFinding[],
      reason: input["reason"] as string,
    },
  };
}

export interface BuildReviewFindingInput {
  finding_id: string;
  dimension: ReviewDimension;
  severity: ReviewSeverity;
  file: string;
  location: string;
  description: string;
  impact: string;
  recommendation: string;
}

export function buildReviewFinding(
  input: BuildReviewFindingInput,
): ReviewFinding {
  return {
    finding_id: input.finding_id,
    dimension: input.dimension,
    severity: input.severity,
    file: input.file,
    location: input.location,
    description: input.description,
    impact: input.impact,
    recommendation: input.recommendation,
  };
}

export interface BuildReviewAnalysisInput {
  result: ReviewResult;
  reviewed_commit_sha: string;
  findings?: readonly ReviewFinding[];
  reason: string;
}

export function buildReviewAnalysis(
  input: BuildReviewAnalysisInput,
): ReviewAnalysis {
  return {
    result: input.result,
    reviewed_commit_sha: input.reviewed_commit_sha,
    findings: [...(input.findings ?? [])],
    reason: input.reason,
  };
}