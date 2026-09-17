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
    },
  };
}