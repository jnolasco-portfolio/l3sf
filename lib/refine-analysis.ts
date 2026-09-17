// Refine Sub-agent output schema (spec ID #9, #21, #33).
// The Refine Sub-agent emits a `RefineAnalysis` block describing the spec file
// it wrote (path, version, the exact acceptance-criteria version the spec
// carries, and the template sections present). The Orchestrator enforces the
// guards in orchestrator-decide.ts: T06 (ready-to-spec -> spec-awaiting-human)
// requires a populated `refine_analysis` with a versioned spec covering every
// template element.
//
// The human refinement gate (T08/T09/T10) is recorded via a `RefineApproval`
// block carrying `decision` (`approve_refinement` | `request_changes` |
// `reject`) plus the exact spec and acceptance-criteria versions the decision
// refers to (spec ID #21: approval must reference the exact versions).
export const SPEC_ELEMENTS = [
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
] as const;

export type SpecElement = (typeof SPEC_ELEMENTS)[number];

// Canonical `## ` heading for each spec-template element. The Refine Sub-agent
// must use these headings verbatim so the spec file is machine-inspectable.
export const SPEC_SECTION_HEADINGS: Record<SpecElement, string> = {
  problem_statement: "Problem Statement",
  goals_and_non_goals: "Goals and Non-Goals",
  user_or_system_behavior: "User or System Behavior",
  functional_requirements: "Functional Requirements",
  non_functional_requirements: "Non-Functional Requirements",
  testable_acceptance_criteria: "Testable Acceptance Criteria",
  edge_cases: "Edge Cases",
  error_handling_requirements: "Error-Handling Requirements",
  dependencies: "Dependencies",
  data_and_migration_considerations: "Data and Migration Considerations",
  security_and_privacy_considerations: "Security and Privacy Considerations",
  observability_requirements: "Observability Requirements",
  rollback_considerations: "Rollback Considerations",
  applicable_adrs: "Applicable ADRs",
  open_questions: "Open Questions",
};

export interface RefineAnalysis {
  // Path to the spec file the Refine Sub-agent wrote, relative to the repo root.
  spec_path: string;
  spec_version: string;
  // The exact acceptance-criteria version the spec file carries on its own
  // frontmatter; must match `spec_version`'s companion version.
  acceptance_criteria_version: string;
  // The template sections present in the spec file. For T06 the Orchestrator
  // requires every SPEC_ELEMENTS entry.
  elements: SpecElement[];
}

export const REFINEMENT_DECISIONS = [
  "approve_refinement",
  "request_changes",
  "reject",
] as const;

export type RefinementDecision = (typeof REFINEMENT_DECISIONS)[number];

export interface RefineApproval {
  decision: RefinementDecision;
  spec_version: string;
  acceptance_criteria_version: string;
  rationale: string;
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

export function isSpecElement(v: unknown): v is SpecElement {
  return (SPEC_ELEMENTS as readonly unknown[]).includes(v);
}

export function isRefinementDecision(v: unknown): v is RefinementDecision {
  return (REFINEMENT_DECISIONS as readonly unknown[]).includes(v);
}

export function missingSpecElements(
  elements: readonly SpecElement[],
): SpecElement[] {
  return SPEC_ELEMENTS.filter(
    (element) => !(elements as readonly SpecElement[]).includes(element),
  );
}

export function validateRefineAnalysis(
  input: unknown,
): ValidationResult<RefineAnalysis> {
  const issues: ValidationIssue[] = [];

  if (!isObject(input)) {
    return {
      ok: false,
      issues: [{ path: "$", message: "refine_analysis must be an object" }],
    };
  }

  if (!isNonEmptyString(input["spec_path"])) {
    issues.push({ path: "spec_path", message: "must be a non-empty string" });
  }
  if (!isNonEmptyString(input["spec_version"])) {
    issues.push({
      path: "spec_version",
      message: "must be a non-empty string",
    });
  }
  if (!isNonEmptyString(input["acceptance_criteria_version"])) {
    issues.push({
      path: "acceptance_criteria_version",
      message: "must be a non-empty string",
    });
  }
  if (!Array.isArray(input["elements"])) {
    issues.push({ path: "elements", message: "must be an array" });
  } else if (!input["elements"].every(isSpecElement)) {
    issues.push({
      path: "elements",
      message: `each entry must be one of: ${SPEC_ELEMENTS.join(", ")}`,
    });
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    result: {
      spec_path: input["spec_path"] as string,
      spec_version: input["spec_version"] as string,
      acceptance_criteria_version: input["acceptance_criteria_version"] as string,
      elements: input["elements"] as SpecElement[],
    },
  };
}

export function validateRefineApproval(
  input: unknown,
): ValidationResult<RefineApproval> {
  const issues: ValidationIssue[] = [];

  if (!isObject(input)) {
    return {
      ok: false,
      issues: [{ path: "$", message: "refine_approval must be an object" }],
    };
  }

  if (!isRefinementDecision(input["decision"])) {
    issues.push({
      path: "decision",
      message: `must be one of: ${REFINEMENT_DECISIONS.join(", ")}`,
    });
  }
  if (!isNonEmptyString(input["spec_version"])) {
    issues.push({
      path: "spec_version",
      message: "must be a non-empty string (the exact spec version decided on)",
    });
  }
  if (!isNonEmptyString(input["acceptance_criteria_version"])) {
    issues.push({
      path: "acceptance_criteria_version",
      message: "must be a non-empty string (the exact acceptance-criteria version decided on)",
    });
  }
  if (!isNonEmptyString(input["rationale"])) {
    issues.push({
      path: "rationale",
      message: "must be a non-empty string",
    });
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    result: {
      decision: input["decision"] as RefinementDecision,
      spec_version: input["spec_version"] as string,
      acceptance_criteria_version: input["acceptance_criteria_version"] as string,
      rationale: input["rationale"] as string,
    },
  };
}

export interface BuildRefineAnalysisInput {
  spec_path: string;
  spec_version: string;
  acceptance_criteria_version: string;
  elements?: readonly SpecElement[];
}

export function buildRefineAnalysis(
  input: BuildRefineAnalysisInput,
): RefineAnalysis {
  return {
    spec_path: input.spec_path,
    spec_version: input.spec_version,
    acceptance_criteria_version: input.acceptance_criteria_version,
    elements: input.elements !== undefined ? [...input.elements] : [...SPEC_ELEMENTS],
  };
}

export interface BuildRefineApprovalInput {
  decision: RefinementDecision;
  spec_version: string;
  acceptance_criteria_version: string;
  rationale: string;
}

export function buildRefineApproval(
  input: BuildRefineApprovalInput,
): RefineApproval {
  return {
    decision: input.decision,
    spec_version: input.spec_version,
    acceptance_criteria_version: input.acceptance_criteria_version,
    rationale: input.rationale,
  };
}