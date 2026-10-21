// Implement Sub-agent output block (spec ID #11, #21, #28; ticket 06).
//
// The Implement Sub-agent reports its attempt as an `ImplementAnalysis` block:
//
//   - T11 (ready-to-implement -> ready-for-ci): `commit_sha` holds the single
//     implementation commit, `scope_change` is false, and the spec/ac versions
//     name the approved specification it built against.
//   - T12 (ready-to-implement -> awaiting-human-decision), scope divergence:
//     the implementer detected a required scope change and did NOT proceed;
//     `scope_change` is true, `commit_sha` is null, and `scope_change_reason`
//     records the divergence from the approved spec/ADRs so the human decision
//     is grounded.
//   - T12 (ready-to-implement -> awaiting-human-decision), incomplete: the
//     dispatch could not finish — the tool-loop budget ran out, a tool could
//     not run here. `scope_change` is false, `commit_sha` is null, and
//     `incomplete_reason` names the cause. This is not a scope problem, and
//     filing it as one sent the human to "approve_scope_change" for a ticket
//     whose scope was never wrong.
//
// The schema enforces that split: exactly one of the three, never two.
export interface ImplementAnalysis {
  // SHA of the single implementation commit; null when the implementer did not
  // commit.
  commit_sha: string | null;
  // The approved specification the implementation follows (recorded for audit;
  // exact-version equality against the T08 approval is a deferred-scope versioning check).
  spec_version: string;
  acceptance_criteria_version: string;
  files_changed: string[];
  tests_added: string[];
  // Known limitations and unresolved risks the Orchestrator records in the
  // ticket's `## Audit` for the Review Sub-agent to check.
  known_limitations: string[];
  // true when the implementer stopped rather than guess outside the approved scope.
  scope_change: boolean;
  scope_change_reason: string | null;
  // Why the dispatch ended without a commit, when the reason is not a scope
  // divergence. Null on a committed and on a scope-change analysis.
  incomplete_reason: string | null;
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export type ValidationResult<T> =
  | { ok: true; result: T }
  | { ok: false; issues: ValidationIssue[] };

const GIT_SHA_PATTERN = /^[0-9a-f]{7,40}$/i;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

export function isGitSha(v: unknown): v is string {
  return typeof v === "string" && GIT_SHA_PATTERN.test(v);
}

export function validateImplementAnalysis(
  input: unknown,
): ValidationResult<ImplementAnalysis> {
  const issues: ValidationIssue[] = [];

  if (!isObject(input)) {
    return {
      ok: false,
      issues: [{ path: "$", message: "implement_analysis must be an object" }],
    };
  }

  if (input["commit_sha"] !== null && !isGitSha(input["commit_sha"])) {
    issues.push({
      path: "commit_sha",
      message: "must be null or a git commit SHA (7-40 hex characters)",
    });
  }

  if (!isNonEmptyString(input["spec_version"])) {
    issues.push({
      path: "spec_version",
      message: "must be a non-empty string naming the approved spec version",
    });
  }

  if (!isNonEmptyString(input["acceptance_criteria_version"])) {
    issues.push({
      path: "acceptance_criteria_version",
      message: "must be a non-empty string naming the approved acceptance-criteria version",
    });
  }

  for (const key of ["files_changed", "tests_added", "known_limitations"] as const) {
    const v = input[key];
    if (!Array.isArray(v)) {
      issues.push({ path: key, message: "must be an array" });
    } else if (!v.every((x) => typeof x === "string")) {
      issues.push({ path: key, message: "each entry must be a string" });
    }
  }

  if (typeof input["scope_change"] !== "boolean") {
    issues.push({ path: "scope_change", message: "must be a boolean" });
  }

  if (input["scope_change_reason"] !== null && !isNonEmptyString(input["scope_change_reason"])) {
    issues.push({
      path: "scope_change_reason",
      message: "must be null or a non-empty string",
    });
  }

  // The field is optional on the wire — the schema defaults it to null, so
  // a model that omits it on a committed or scope-change envelope parses
  // cleanly. An absent field means "not an incomplete dispatch".
  const rawIncomplete = input["incomplete_reason"];
  if (
    rawIncomplete !== null &&
    rawIncomplete !== undefined &&
    !isNonEmptyString(rawIncomplete)
  ) {
    issues.push({
      path: "incomplete_reason",
      message: "must be null or a non-empty string",
    });
  }

  // Cross-field consistency: exactly one of three states.
  //
  //   1. committed  — a commit landed, no divergence, nothing outstanding.
  //   2. divergence — the implementer stopped rather than guess outside the
  //      approved scope, and named the divergence.
  //   3. incomplete — the dispatch could not finish, and the reason is not a
  //      divergence.
  const scopeChange = input["scope_change"];
  const incompleteReason = rawIncomplete ?? null;
  if (scopeChange === true) {
    if (input["commit_sha"] !== null) {
      issues.push({
        path: "commit_sha",
        message:
          "must be null when scope_change is true (the implementer does not commit when it stops for a scope change)",
      });
    }
    if (!isNonEmptyString(input["scope_change_reason"])) {
      issues.push({
        path: "scope_change_reason",
        message:
          "must be a non-empty string when scope_change is true so the human decision is grounded",
      });
    }
    if (incompleteReason !== null) {
      issues.push({
        path: "incomplete_reason",
        message:
          "must be null when scope_change is true (a scope divergence and an incomplete dispatch are different states)",
      });
    }
  } else if (scopeChange === false) {
    if (incompleteReason !== null) {
      // The incomplete state: no commit, no divergence, a named cause.
      if (input["commit_sha"] !== null) {
        issues.push({
          path: "commit_sha",
          message:
            "must be null when incomplete_reason is set (the dispatch did not land a commit)",
        });
      }
      if (input["scope_change_reason"] !== null) {
        issues.push({
          path: "scope_change_reason",
          message:
            "must be null when incomplete_reason is set (an incomplete dispatch is not a scope divergence)",
        });
      }
    } else {
      if (!isGitSha(input["commit_sha"])) {
        issues.push({
          path: "commit_sha",
          message:
            "must be a git commit SHA when scope_change is false and nothing is outstanding (a completed implementation commits)",
        });
      }
      if (input["scope_change_reason"] !== null) {
        issues.push({
          path: "scope_change_reason",
          message:
            "must be null when scope_change is false (no pending scope-change rationale)",
        });
      }
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    result: {
      commit_sha: input["commit_sha"] as string | null,
      spec_version: input["spec_version"] as string,
      acceptance_criteria_version: input["acceptance_criteria_version"] as string,
      files_changed: input["files_changed"] as string[],
      tests_added: input["tests_added"] as string[],
      known_limitations: input["known_limitations"] as string[],
      scope_change: input["scope_change"] as boolean,
      scope_change_reason: input["scope_change_reason"] as string | null,
      incomplete_reason:
        incompleteReason === null ? null : (incompleteReason as string),
    },
  };
}

export interface BuildImplementAnalysisInput {
  commit_sha?: string | null;
  spec_version: string;
  acceptance_criteria_version: string;
  files_changed?: string[];
  tests_added?: string[];
  known_limitations?: string[];
  scope_change?: boolean;
  scope_change_reason?: string | null;
  incomplete_reason?: string | null;
}

export function buildImplementAnalysis(
  input: BuildImplementAnalysisInput,
): ImplementAnalysis {
  return {
    commit_sha: input.commit_sha ?? null,
    spec_version: input.spec_version,
    acceptance_criteria_version: input.acceptance_criteria_version,
    files_changed: [...(input.files_changed ?? [])],
    tests_added: [...(input.tests_added ?? [])],
    known_limitations: [...(input.known_limitations ?? [])],
    scope_change: input.scope_change ?? false,
    scope_change_reason: input.scope_change_reason ?? null,
    incomplete_reason: input.incomplete_reason ?? null,
  };
}