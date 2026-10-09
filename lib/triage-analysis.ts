// Triage Sub-agent output schema (spec ID #8, #22, #32).
// The Triage Sub-agent emits two structured blocks:
//   - classification:     work_type, urgency, impact, dependencies, risks
//   - duplicate_analysis: is_duplicate, candidate_ticket_ids, similarity_reason, recommended_action
// The Orchestrator enforces the "may not close a duplicate without recording the related ticket
// and rationale" guard from orchestrator-decide.ts when T03 (needs-triage -> wontfix) carries a
// duplicate_analysis marked is_duplicate: true.
export const WORK_TYPES = [
  "feature",
  "bug",
  "refactor",
  "chore",
  "docs",
  "test",
] as const;

export type WorkType = (typeof WORK_TYPES)[number];

export const URGENCY_LEVELS = ["low", "medium", "high", "critical"] as const;

export type UrgencyLevel = (typeof URGENCY_LEVELS)[number];

export const IMPACT_LEVELS = ["low", "medium", "high"] as const;

export type ImpactLevel = (typeof IMPACT_LEVELS)[number];

export const IS_DUPLICATE_VALUES = [true, false, "uncertain"] as const;

export type IsDuplicate = (typeof IS_DUPLICATE_VALUES)[number];

export const DUPLICATE_RECOMMENDED_ACTIONS = [
  "link",
  "close_as_duplicate",
  "continue_investigation",
] as const;

export type RecommendedAction = (typeof DUPLICATE_RECOMMENDED_ACTIONS)[number];

export interface TriageClassification {
  work_type: WorkType;
  urgency: UrgencyLevel;
  impact: ImpactLevel;
  dependencies: string[];
  risks: string[];
}

export interface TriageDuplicateAnalysis {
  is_duplicate: IsDuplicate;
  candidate_ticket_ids: string[];
  similarity_reason: string;
  recommended_action: RecommendedAction;
}

export interface TriageAnalysis {
  classification: TriageClassification;
  duplicate_analysis: TriageDuplicateAnalysis;
  body_quote: string;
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
  return typeof v === "string" && v.length > 0;
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

export function isWorkType(v: unknown): v is WorkType {
  return (WORK_TYPES as readonly unknown[]).includes(v);
}

export function isUrgency(v: unknown): v is UrgencyLevel {
  return (URGENCY_LEVELS as readonly unknown[]).includes(v);
}

export function isImpact(v: unknown): v is ImpactLevel {
  return (IMPACT_LEVELS as readonly unknown[]).includes(v);
}

export function isIsDuplicate(v: unknown): v is IsDuplicate {
  return (IS_DUPLICATE_VALUES as readonly unknown[]).includes(v);
}

export function isRecommendedAction(v: unknown): v is RecommendedAction {
  return (DUPLICATE_RECOMMENDED_ACTIONS as readonly unknown[]).includes(v);
}

export function validateTriageAnalysis(input: unknown): ValidationResult<TriageAnalysis> {
  const issues: ValidationIssue[] = [];

  if (!isObject(input)) {
    return {
      ok: false,
      issues: [{ path: "$", message: "triage_analysis must be an object" }],
    };
  }

  const classification = input["classification"];
  if (!isObject(classification)) {
    issues.push({
      path: "classification",
      message: "must be an object",
    });
  } else {
    if (!isWorkType(classification["work_type"])) {
      issues.push({
        path: "classification.work_type",
        message: `must be one of: ${WORK_TYPES.join(", ")}`,
      });
    }
    if (!isUrgency(classification["urgency"])) {
      issues.push({
        path: "classification.urgency",
        message: `must be one of: ${URGENCY_LEVELS.join(", ")}`,
      });
    }
    if (!isImpact(classification["impact"])) {
      issues.push({
        path: "classification.impact",
        message: `must be one of: ${IMPACT_LEVELS.join(", ")}`,
      });
    }
    if (!isStringArray(classification["dependencies"])) {
      issues.push({
        path: "classification.dependencies",
        message: "must be an array of strings",
      });
    }
    if (!isStringArray(classification["risks"])) {
      issues.push({
        path: "classification.risks",
        message: "must be an array of strings",
      });
    }
  }

  const duplicateAnalysis = input["duplicate_analysis"];
  if (!isObject(duplicateAnalysis)) {
    issues.push({
      path: "duplicate_analysis",
      message: "must be an object",
    });
  } else {
    if (!isIsDuplicate(duplicateAnalysis["is_duplicate"])) {
      issues.push({
        path: "duplicate_analysis.is_duplicate",
        message: `must be one of: ${IS_DUPLICATE_VALUES.map(String).join(", ")}`,
      });
    }
    if (!isStringArray(duplicateAnalysis["candidate_ticket_ids"])) {
      issues.push({
        path: "duplicate_analysis.candidate_ticket_ids",
        message: "must be an array of strings",
      });
    }
    if (!isNonEmptyString(duplicateAnalysis["similarity_reason"])) {
      issues.push({
        path: "duplicate_analysis.similarity_reason",
        message: "must be a non-empty string",
      });
    }
    if (!isRecommendedAction(duplicateAnalysis["recommended_action"])) {
      issues.push({
        path: "duplicate_analysis.recommended_action",
        message: `must be one of: ${DUPLICATE_RECOMMENDED_ACTIONS.join(", ")}`,
      });
    }
  }

  if (!isNonEmptyString(input["body_quote"])) {
    issues.push({
      path: "body_quote",
      message: "must be a non-empty string",
    });
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    result: {
      classification: {
        work_type: (classification as Record<string, unknown>)["work_type"] as WorkType,
        urgency: (classification as Record<string, unknown>)["urgency"] as UrgencyLevel,
        impact: (classification as Record<string, unknown>)["impact"] as ImpactLevel,
        dependencies: (classification as Record<string, unknown>)["dependencies"] as string[],
        risks: (classification as Record<string, unknown>)["risks"] as string[],
      },
      duplicate_analysis: {
        is_duplicate: (duplicateAnalysis as Record<string, unknown>)["is_duplicate"] as IsDuplicate,
        candidate_ticket_ids: (duplicateAnalysis as Record<string, unknown>)["candidate_ticket_ids"] as string[],
        similarity_reason: (duplicateAnalysis as Record<string, unknown>)["similarity_reason"] as string,
        recommended_action: (duplicateAnalysis as Record<string, unknown>)["recommended_action"] as RecommendedAction,
      },
      body_quote: input["body_quote"] as string,
    },
  };
}

export interface BuildTriageDuplicateAnalysisInput {
  is_duplicate?: IsDuplicate;
  candidate_ticket_ids?: string[];
  similarity_reason: string;
  recommended_action?: RecommendedAction;
}

export function buildTriageDuplicateAnalysis(
  input: BuildTriageDuplicateAnalysisInput,
): TriageDuplicateAnalysis {
  return {
    is_duplicate: input.is_duplicate ?? false,
    candidate_ticket_ids: input.candidate_ticket_ids ?? [],
    similarity_reason: input.similarity_reason,
    recommended_action: input.recommended_action ?? "continue_investigation",
  };
}

export interface BuildTriageClassificationInput {
  work_type: WorkType;
  urgency: UrgencyLevel;
  impact: ImpactLevel;
  dependencies?: string[];
  risks?: string[];
}

export function buildTriageClassification(
  input: BuildTriageClassificationInput,
): TriageClassification {
  return {
    work_type: input.work_type,
    urgency: input.urgency,
    impact: input.impact,
    dependencies: input.dependencies ?? [],
    risks: input.risks ?? [],
  };
}

export interface BuildTriageAnalysisInput {
  classification: BuildTriageClassificationInput;
  duplicate_analysis: BuildTriageDuplicateAnalysisInput;
  body_quote: string;
}

export function buildTriageAnalysis(input: BuildTriageAnalysisInput): TriageAnalysis {
  return {
    classification: buildTriageClassification(input.classification),
    duplicate_analysis: buildTriageDuplicateAnalysis(input.duplicate_analysis),
    body_quote: input.body_quote,
  };
}