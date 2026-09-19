// DEPRECATED — superseded by lib/engine/envelope.ts:DispatchEnvelopeSchema
// (Zod discriminated union keyed by `kind`). The hand-written validator below
// remains in place during the Phase 1 cut-over (ticket 02) so existing call
// sites in `lib/orchestrator-decide.ts` and the role-by-role analysis tests
// keep compiling; the file is removed in ticket 06 once the write verbs route
// through the dispatch primitive.
//
// Triage Sub-agent output block (`agent === "dsf-triage"`) re-uses the
// TriageAnalysis schema and validator from lib/triage-analysis.ts so the
// envelope boundary enforces the same union constraints (work_type, urgency,
// impact, recommended_action) as the standalone validator. All other
// Sub-agents leave `triage_analysis` null (the default).
import { validateTriageAnalysis, type TriageAnalysis } from "./triage-analysis.ts";
import {
  validateRefineAnalysis,
  validateRefineApproval,
  type RefineAnalysis,
  type RefineApproval,
} from "./refine-analysis.ts";
import {
  validateCiAnalysis,
  type CiAnalysis,
} from "./ci-classification.ts";
import {
  validateImplementAnalysis,
  type ImplementAnalysis,
} from "./implement-analysis.ts";
import {
  validateReviewAnalysis,
  type ReviewAnalysis,
} from "./review-analysis.ts";
import {
  validateVerificationAnalysis,
  type VerificationAnalysis,
} from "./verify-analysis.ts";
import {
  validateMergeAnalysis,
  type MergeAnalysis,
} from "./merge-analysis.ts";

export const AGENT_RESULT_STATUSES = [
  "succeeded",
  "needs_info",
  "blocked",
  "failed",
  "human_decision_required",
] as const;

export type AgentResultStatus = (typeof AGENT_RESULT_STATUSES)[number];

export const ARTIFACT_TYPES = [
  "specification",
  "acceptance-criteria",
  "diff",
  "commit",
  "test-report",
  "build-log",
  "review",
  "approval",
  "verification",
  "merge-record",
] as const;

export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

export interface OutputArtifact {
  artifact_id: string;
  type: ArtifactType;
  uri: string;
  content_sha256: string;
  created_at: string;
}

export interface ArtifactRef {
  artifact_id: string;
}

// All other Sub-agents leave `triage_analysis` null (the default).
export interface AgentResult {
  operation_id: string;
  ticket_id: string;
  agent: string;
  status: AgentResultStatus;
  proposed_state: string | null;
  current_state_observed: string;
  reason: string;
  output_artifacts: OutputArtifact[];
  evidence_refs: ArtifactRef[];
  warnings: string[];
  errors: string[];
  created_at: string;
  triage_analysis: TriageAnalysis | null;
  // The Refine Sub-agent (`agent === "dsf-refine"`) populates this block on
  // every T06 (ready-to-spec -> spec-awaiting-human) proposal to describe the
  // spec file it wrote. All other Sub-agents leave it null.
  refine_analysis: RefineAnalysis | null;
  // The Orchestrator, recording a human decision at the refinement gate
  // (T08/T09/T10), populates this block with the decision and the exact spec
  // and acceptance-criteria versions it refers to. All other envelopes leave
  // it null.
  refine_approval: RefineApproval | null;
  // The Implement Sub-agent (`agent === "dsf-implement"`) populates this block
  // on every T11/T12 attempt: it reports the implementation commit it made (or
  // the scope change that stopped it). All other Sub-agents leave it null.
  implement_analysis: ImplementAnalysis | null;
  // The Review Sub-agent (`agent === "dsf-review"`) populates this block on
  // every T17/T18/T19 proposal: it reports the review verdict, the commit it
  // evaluated, and the review_finding records. All other Sub-agents leave it
  // null.
  review_analysis: ReviewAnalysis | null;
  // The Orchestrator, after running CI inline at the ready-for-ci gate (T13/T14/
  // T16), populates this block with the classified result. All other envelopes
  // leave it null.
  ci_analysis: CiAnalysis | null;
  // The Verify Sub-agent (`agent === "dsf-verify"`) populates this block on
  // every T20/T21/T23 proposal: it reports the verdict (passed/failed/blocked),
  // the exact commit it validated, and the per-criterion status mix. All other
  // Sub-agents leave it null.
  verification_analysis: VerificationAnalysis | null;
  // The Merge Sub-agent (`agent === "dsf-merge"`) populates this block on every
  // T28/T29 proposal: it reports the merge outcome, the guard-validated
  // branch/commit/strategy, and the full merge record when a merge happened.
  // All other Sub-agents leave it null.
  merge_analysis: MergeAnalysis | null;
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export type ValidationResult =
  | { ok: true; result: AgentResult }
  | { ok: false; issues: ValidationIssue[] };

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

function isStringOrNull(v: unknown): v is string | null {
  return v === null || typeof v === "string";
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

function isArtifactRef(v: unknown): v is ArtifactRef {
  return (
    isObject(v) &&
    isNonEmptyString(v["artifact_id"]) &&
    typeof v["artifact_id"] === "string"
  );
}

function isOutputArtifact(v: unknown): v is OutputArtifact {
  return (
    isObject(v) &&
    isNonEmptyString(v["artifact_id"]) &&
    typeof v["type"] === "string" &&
    (ARTIFACT_TYPES as readonly string[]).includes(v["type"]) &&
    typeof v["uri"] === "string" &&
    typeof v["content_sha256"] === "string" &&
    typeof v["created_at"] === "string"
  );
}

export function validateAgentResult(input: unknown): ValidationResult {
  const issues: ValidationIssue[] = [];

  if (!isObject(input)) {
    return {
      ok: false,
      issues: [{ path: "$", message: "agent_result must be an object" }],
    };
  }

  if (!isNonEmptyString(input["operation_id"])) {
    issues.push({
      path: "operation_id",
      message: "must be a non-empty string",
    });
  }
  if (!isNonEmptyString(input["ticket_id"])) {
    issues.push({
      path: "ticket_id",
      message: "must be a non-empty string",
    });
  }
  if (!isNonEmptyString(input["agent"])) {
    issues.push({
      path: "agent",
      message: "must be a non-empty string",
    });
  }
  if (
    typeof input["status"] !== "string" ||
    !(AGENT_RESULT_STATUSES as readonly string[]).includes(input["status"])
  ) {
    issues.push({
      path: "status",
      message: `must be one of: ${AGENT_RESULT_STATUSES.join(", ")}`,
    });
  }
  if (!isStringOrNull(input["proposed_state"])) {
    issues.push({
      path: "proposed_state",
      message: "must be a string or null",
    });
  }
  if (!isNonEmptyString(input["current_state_observed"])) {
    issues.push({
      path: "current_state_observed",
      message: "must be a non-empty string",
    });
  }
  if (!isNonEmptyString(input["reason"])) {
    issues.push({
      path: "reason",
      message: "must be a non-empty string",
    });
  }
  if (!Array.isArray(input["output_artifacts"])) {
    issues.push({
      path: "output_artifacts",
      message: "must be an array",
    });
  } else if (!input["output_artifacts"].every(isOutputArtifact)) {
    issues.push({
      path: "output_artifacts",
      message:
        "each artifact must have artifact_id (non-empty string), type (one of the allowed artifact types), uri (string), content_sha256 (string), and created_at (string)",
    });
  }
  if (!Array.isArray(input["evidence_refs"])) {
    issues.push({
      path: "evidence_refs",
      message: "must be an array",
    });
  } else if (!input["evidence_refs"].every(isArtifactRef)) {
    issues.push({
      path: "evidence_refs",
      message: "each entry must be an object with a non-empty artifact_id",
    });
  }
  if (!isStringArray(input["warnings"])) {
    issues.push({
      path: "warnings",
      message: "must be an array of strings",
    });
  }
  if (!isStringArray(input["errors"])) {
    issues.push({
      path: "errors",
      message: "must be an array of strings",
    });
  }
  if (!isNonEmptyString(input["created_at"])) {
    issues.push({
      path: "created_at",
      message: "must be a non-empty string (timestamp)",
    });
  }

  // `triage_analysis` is optional in the wire format (it is only populated by
  // the Triage Sub-agent) and defaults to `null` when absent.
  const rawTriageAnalysis = input["triage_analysis"];
  let triageAnalysis: TriageAnalysis | null = null;
  if (rawTriageAnalysis !== undefined && rawTriageAnalysis !== null) {
    const validation = validateTriageAnalysis(rawTriageAnalysis);
    if (!validation.ok) {
      issues.push({
        path: "triage_analysis",
        message:
          "when present must be a schema-valid TriageAnalysis: " +
          validation.issues.map((i) => `${i.path}: ${i.message}`).join("; "),
      });
    } else {
      triageAnalysis = validation.result;
    }
  }

  // `refine_analysis` is optional in the wire format (only populated by the
  // Refine Sub-agent) and defaults to `null` when absent.
  const rawRefineAnalysis = input["refine_analysis"];
  let refineAnalysis: RefineAnalysis | null = null;
  if (rawRefineAnalysis !== undefined && rawRefineAnalysis !== null) {
    const validation = validateRefineAnalysis(rawRefineAnalysis);
    if (!validation.ok) {
      issues.push({
        path: "refine_analysis",
        message:
          "when present must be a schema-valid RefineAnalysis: " +
          validation.issues.map((i) => `${i.path}: ${i.message}`).join("; "),
      });
    } else {
      refineAnalysis = validation.result;
    }
  }

  // `refine_approval` is optional in the wire format (only populated by the
  // Orchestrator at the refinement gate) and defaults to `null` when absent.
  const rawRefineApproval = input["refine_approval"];
  let refineApproval: RefineApproval | null = null;
  if (rawRefineApproval !== undefined && rawRefineApproval !== null) {
    const validation = validateRefineApproval(rawRefineApproval);
    if (!validation.ok) {
      issues.push({
        path: "refine_approval",
        message:
          "when present must be a schema-valid RefineApproval: " +
          validation.issues.map((i) => `${i.path}: ${i.message}`).join("; "),
      });
    } else {
      refineApproval = validation.result;
    }
  }

  // `implement_analysis` is optional in the wire format (only populated by the
  // Implement Sub-agent) and defaults to `null` when absent.
  const rawImplementAnalysis = input["implement_analysis"];
  let implementAnalysis: ImplementAnalysis | null = null;
  if (rawImplementAnalysis !== undefined && rawImplementAnalysis !== null) {
    const validation = validateImplementAnalysis(rawImplementAnalysis);
    if (!validation.ok) {
      issues.push({
        path: "implement_analysis",
        message:
          "when present must be a schema-valid ImplementAnalysis: " +
          validation.issues.map((i) => `${i.path}: ${i.message}`).join("; "),
      });
    } else {
      implementAnalysis = validation.result;
    }
  }

  // `review_analysis` is optional in the wire format (only populated by the
  // Review Sub-agent) and defaults to `null` when absent.
  const rawReviewAnalysis = input["review_analysis"];
  let reviewAnalysis: ReviewAnalysis | null = null;
  if (rawReviewAnalysis !== undefined && rawReviewAnalysis !== null) {
    const validation = validateReviewAnalysis(rawReviewAnalysis);
    if (!validation.ok) {
      issues.push({
        path: "review_analysis",
        message:
          "when present must be a schema-valid ReviewAnalysis: " +
          validation.issues.map((i) => `${i.path}: ${i.message}`).join("; "),
      });
    } else {
      reviewAnalysis = validation.result;
    }
  }

  // `verification_analysis` is optional in the wire format (only populated by
  // the Verify Sub-agent) and defaults to `null` when absent.
  const rawVerificationAnalysis = input["verification_analysis"];
  let verificationAnalysis: VerificationAnalysis | null = null;
  if (rawVerificationAnalysis !== undefined && rawVerificationAnalysis !== null) {
    const validation = validateVerificationAnalysis(rawVerificationAnalysis);
    if (!validation.ok) {
      issues.push({
        path: "verification_analysis",
        message:
          "when present must be a schema-valid VerificationAnalysis: " +
          validation.issues.map((i) => `${i.path}: ${i.message}`).join("; "),
      });
    } else {
      verificationAnalysis = validation.result;
    }
  }

  // `merge_analysis` is optional in the wire format (only populated by the
  // Merge Sub-agent) and defaults to `null` when absent.
  const rawMergeAnalysis = input["merge_analysis"];
  let mergeAnalysis: MergeAnalysis | null = null;
  if (rawMergeAnalysis !== undefined && rawMergeAnalysis !== null) {
    const validation = validateMergeAnalysis(rawMergeAnalysis);
    if (!validation.ok) {
      issues.push({
        path: "merge_analysis",
        message:
          "when present must be a schema-valid MergeAnalysis: " +
          validation.issues.map((i) => `${i.path}: ${i.message}`).join("; "),
      });
    } else {
      mergeAnalysis = validation.result;
    }
  }

  // `ci_analysis` is optional in the wire format (only populated by the
  // Orchestrator after it runs CI inline) and defaults to `null` when absent.
  const rawCiAnalysis = input["ci_analysis"];
  let ciAnalysis: CiAnalysis | null = null;
  if (rawCiAnalysis !== undefined && rawCiAnalysis !== null) {
    const validation = validateCiAnalysis(rawCiAnalysis);
    if (!validation.ok) {
      issues.push({
        path: "ci_analysis",
        message:
          "when present must be a schema-valid CiAnalysis: " +
          validation.issues.map((i) => `${i.path}: ${i.message}`).join("; "),
      });
    } else {
      ciAnalysis = validation.result;
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    result: {
      operation_id: input["operation_id"] as string,
      ticket_id: input["ticket_id"] as string,
      agent: input["agent"] as string,
      status: input["status"] as AgentResultStatus,
      proposed_state: input["proposed_state"] as string | null,
      current_state_observed: input["current_state_observed"] as string,
      reason: input["reason"] as string,
      output_artifacts: input["output_artifacts"] as OutputArtifact[],
      evidence_refs: input["evidence_refs"] as ArtifactRef[],
      warnings: input["warnings"] as string[],
      errors: input["errors"] as string[],
      created_at: input["created_at"] as string,
      triage_analysis: triageAnalysis,
      refine_analysis: refineAnalysis,
      refine_approval: refineApproval,
      implement_analysis: implementAnalysis,
      review_analysis: reviewAnalysis,
      verification_analysis: verificationAnalysis,
      merge_analysis: mergeAnalysis,
      ci_analysis: ciAnalysis,
    },
  };
}