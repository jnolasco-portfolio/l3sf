// Verify Sub-agent output schema (spec ID #14, #23; ticket 08).
//
// The Verify Sub-agent builds the implementation, runs the acceptance criteria
// against the exact reviewed commit, and reports its result as a
// `VerificationAnalysis` block:
//
//   - `commit_sha` — the exact commit the Verify Sub-agent exercised. This MUST
//     be the implementation commit recorded in the ticket's `## Audit` (the T11
//     event); `implementationCommitFromAudit` gives the Orchestrator a
//     machine-checkable pin so verification cannot be re-derived against any
//     other tree.
//   - `acceptance_criteria_results[]` — one entry per acceptance criterion with
//     a per-criterion status:
//       `passed`  — the criterion's behavior was observed,
//       `failed`  — the criterion is NOT satisfied (a product failure),
//       `not_run` — the criterion was not exercised (unverified),
//       `blocked` — the environment prevented verifying the criterion.
//   - `commands_run[]` — every shell command the verifier executed, for
//     reproducibility.
//   - `environment` — operating_system, runtime_versions, and the
//     dependency_lock_hash (the sha256 of the lockfile, or null when no
//     lockfile exists).
//   - `result` — the overall verdict: `passed`, `failed` (a product failure),
//     or `blocked` (an environment failure). The result/criteria consistency
//     rules (below) encode the ticket-08 split:
//       `passed`  -> every criterion `passed` (verification cannot pass if any
//                    required criterion is failed, unverified, or blocked),
//       `failed`  -> at least one criterion `failed`,
//       `blocked` -> no failed criterion, at least one `not_run`/`blocked`.
//
// The Orchestrator feeds this split into its step-9h guard
// (orchestrator-decide.ts) so the routing is deterministic (spec ID #14):
//
//   - `passed`  -> T20  (ready-for-verify -> awaiting-human-decision),
//   - `failed`  -> T21  (ready-for-verify -> ready-to-implement) with the
//                  failing criteria listed in the audit event's reason,
//   - `blocked` -> T23  (ready-for-verify -> awaiting-human-decision) as the
//                  current-scope substitute for the T22 (`blocked` state, per
//                  ADR-0005; activated in `ac63f71`) because an environment
//                  failure needs a human decision, not an implementation pass.
import { isGitSha } from "./implement-analysis.ts";
import type { AuditEvent } from "./audit-log.ts";

export const VERIFICATION_RESULTS = ["passed", "failed", "blocked"] as const;

export type VerificationResult = (typeof VERIFICATION_RESULTS)[number];

export const ACCEPTANCE_CRITERION_STATUSES = [
  "passed",
  "failed",
  "not_run",
  "blocked",
] as const;

export type AcceptanceCriterionStatus = (typeof ACCEPTANCE_CRITERION_STATUSES)[number];

// Optional `kind` discriminator on a per-criterion evidence reference. Lets the
// verifier distinguish UI captures (screenshot, console, network, trace) from
// CLI command output (command) and generic artifacts (artifact). The field is
// optional so existing envelopes that omit `kind` remain valid; UI ACs should
// set `kind` to at least one of `screenshot | console | network | trace` so the
// orchestrator and the human reviewer can locate the visual proof.
export const EVIDENCE_REF_KINDS = [
  "screenshot",
  "console",
  "network",
  "trace",
  "command",
  "artifact",
] as const;

export type EvidenceRefKind = (typeof EVIDENCE_REF_KINDS)[number];

export function isEvidenceRefKind(v: unknown): v is EvidenceRefKind {
  return (EVIDENCE_REF_KINDS as readonly unknown[]).includes(v);
}

// A per-criterion evidence reference. Structurally identical to `ArtifactRef`
// in lib/engine/envelope.ts but defined locally so the analysis modules stay
// free of engine-layer imports (the cut-over deleted lib/agent-result.ts, which
// used to be this module's only consumer of that envelope vocabulary).
export interface EvidenceRef {
  artifact_id: string;
  kind?: EvidenceRefKind;
}

export interface AcceptanceCriterionResult {
  criterion_id: string;
  // One per-criterion verdict. `failed` marks a product failure (the criterion
  // is not satisfied); `not_run` marks an unverified criterion; `blocked`
  // marks a criterion the environment prevented the verifier from exercising.
  status: AcceptanceCriterionStatus;
  // Points at the verification artifacts produced for this criterion.
  evidence_refs: EvidenceRef[];
  // Short human-readable note on how the criterion was verified (or why not).
  notes: string;
}

export interface VerificationEnvironment {
  operating_system: string;
  runtime_versions: Record<string, string>;
  // sha256 of the dependency lockfile content, or null when the project has no
  // lockfile. Lets a human reproduce the exact dependency set.
  dependency_lock_hash: string | null;
}

export interface VerificationAnalysis {
  // The exact implementation commit that was verified (must equal the commit
  // recorded in the ticket's T11 audit event — never a re-derived commit).
  commit_sha: string;
  // One entry per acceptance criterion.
  acceptance_criteria_results: AcceptanceCriterionResult[];
  commands_run: string[];
  environment: VerificationEnvironment;
  result: VerificationResult;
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

function isString(v: unknown): v is string {
  return typeof v === "string";
}

function isRecordOfStrings(v: unknown): v is Record<string, string> {
  return (
    isObject(v) &&
    Object.values(v).every((value) => isString(value))
  );
}

export function isVerificationResult(v: unknown): v is VerificationResult {
  return (VERIFICATION_RESULTS as readonly unknown[]).includes(v);
}

export function isAcceptanceCriterionStatus(
  v: unknown,
): v is AcceptanceCriterionStatus {
  return (ACCEPTANCE_CRITERION_STATUSES as readonly unknown[]).includes(v);
}

// Criterion helpers backing the step-9h guard and the audit-event bindings.

export function hasCriterionStatus(
  results: readonly AcceptanceCriterionResult[],
  status: AcceptanceCriterionStatus,
): boolean {
  return results.some((r) => r.status === status);
}

// Verification passes only when every required criterion was verified. An
// empty result set cannot pass (there is nothing to pass).
export function allCriteriaPassed(
  results: readonly AcceptanceCriterionResult[],
): boolean {
  return results.length > 0 && results.every((r) => r.status === "passed");
}

export function failingCriteria(
  results: readonly AcceptanceCriterionResult[],
): AcceptanceCriterionResult[] {
  return results.filter((r) => r.status === "failed");
}

// Criteria the environment prevented verifying, or that stayed unrun.
export function unverifiedCriteria(
  results: readonly AcceptanceCriterionResult[],
): AcceptanceCriterionResult[] {
  return results.filter(
    (r) => r.status === "not_run" || r.status === "blocked",
  );
}

function formatCriteria(results: readonly AcceptanceCriterionResult[]): string {
  return results
    .map((r) => `${r.criterion_id} (${r.notes})`)
    .join("; ");
}

// Compact per-criterion outcome summary, e.g. `AC-001=passed, AC-002=passed`.
// The T20 audit binding embeds it so `## Audit` carries the full per-criterion
// outcome of a passing verification (ticket 08 item 10).
export function formatAcceptanceCriteriaSummary(
  results: readonly AcceptanceCriterionResult[],
): string {
  return results
    .map((r) => `${r.criterion_id}=${r.status}`)
    .join(", ");
}

// Formats the failing (product) criteria for the T21 audit event's reason so a
// verification failure is self-describing — "listed in ## Audit" (ticket 08
// item 10).
export function formatFailingCriteria(
  results: readonly AcceptanceCriterionResult[],
): string {
  return formatCriteria(failingCriteria(results));
}

// Formats the unverified/blocked (environment) criteria for the T23 audit
// event's reason so a human can see exactly what the environment prevented.
export function formatUnverifiedCriteria(
  results: readonly AcceptanceCriterionResult[],
): string {
  return formatCriteria(unverifiedCriteria(results));
}

// Extracts the exact implementation commit the ticket was last built against
// from the audit trail: the LAST T11 (ready-to-implement -> ready-for-ci)
// transition event. The commit is bound into the T11 event's reason by
// `transitionReason` in the Orchestrator's decision procedure, in the stable
// shape `[commit: <sha>; spec <v>; acceptance criteria <v>]`. This gives the
// step-9h guard a machine-checkable pin so the Verify Sub-agent must validate
// the exact reviewed commit, never a re-derived one.
//
// The regex is anchored to the trailing binding bracket so prose that merely
// *mentions* a `[commit: <sha>; spec ...]` shaped string before the real
// binding cannot hijack the pin.
export function implementationCommitFromAudit(
  auditEvents: readonly AuditEvent[],
): string | null {
  const commitEvents = [...auditEvents]
    .reverse()
    .filter((e) => e.event_type === "transition" && e.transition_id === "T11");
  if (commitEvents.length === 0) return null;
  const reason = commitEvents[0]?.reason ?? "";
  const match = /\[commit: ([0-9a-f]{7,40}); spec [^\]]*\]\s*$/i.exec(reason);
  return match?.[1] ?? null;
}

// Two SHAs are the same commit when they are equal case-insensitively or one
// is an unambiguous prefix of the other (the audit binds 7-40 hex; the Verify
// Sub-agent may report the full `git rev-parse HEAD` output). `isGitSha` and
// the audit binding are case-insensitive, so the guard must compare the same
// way — a pure byte-for-byte compare would reject legitimate verification.
export function sameCommit(a: string, b: string): boolean {
  const na = a.toLowerCase();
  const nb = b.toLowerCase();
  if (na === nb) return true;
  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  return shorter.length >= 7 && longer.startsWith(shorter);
}

function isEvidenceRef(v: unknown): v is EvidenceRef {
  if (!isObject(v)) return false;
  if (!isNonEmptyString(v["artifact_id"])) return false;
  // `kind` is optional; when present it must be one of the documented
  // discriminators. Invalid `kind` values are rejected so a typo cannot
  // silently fall into the "artifact" bucket.
  if (v["kind"] !== undefined && !isEvidenceRefKind(v["kind"])) {
    return false;
  }
  return true;
}

function isAcceptanceCriterionResult(v: unknown): v is AcceptanceCriterionResult {
  if (!isObject(v)) return false;
  if (!isNonEmptyString(v["criterion_id"])) return false;
  if (!isAcceptanceCriterionStatus(v["status"])) return false;
  if (!Array.isArray(v["evidence_refs"])) return false;
  if (!v["evidence_refs"].every(isEvidenceRef)) return false;
  if (!isNonEmptyString(v["notes"])) return false;
  return true;
}

function isVerificationEnvironment(v: unknown): v is VerificationEnvironment {
  if (!isObject(v)) return false;
  if (!isNonEmptyString(v["operating_system"])) return false;
  if (!isRecordOfStrings(v["runtime_versions"])) return false;
  if (v["dependency_lock_hash"] !== null && !isNonEmptyString(v["dependency_lock_hash"])) {
    return false;
  }
  return true;
}

export function validateVerificationAnalysis(
  input: unknown,
): ValidationResult<VerificationAnalysis> {
  const issues: ValidationIssue[] = [];

  if (!isObject(input)) {
    return {
      ok: false,
      issues: [{ path: "$", message: "verification_analysis must be an object" }],
    };
  }

  if (!isGitSha(input["commit_sha"])) {
    issues.push({
      path: "commit_sha",
      message: "must be a git commit SHA (7-40 hex characters)",
    });
  }

  if (!Array.isArray(input["acceptance_criteria_results"])) {
    issues.push({
      path: "acceptance_criteria_results",
      message: "must be an array",
    });
  } else if (!input["acceptance_criteria_results"].every(isAcceptanceCriterionResult)) {
    issues.push({
      path: "acceptance_criteria_results",
      message:
        "each entry must have criterion_id (non-empty string), status (one of: " +
        "passed, failed, not_run, blocked), evidence_refs (array of { artifact_id, " +
        "kind?: 'screenshot' | 'console' | 'network' | 'trace' | 'command' | 'artifact' }), " +
        "and notes (string)",
    });
  }

  if (!Array.isArray(input["commands_run"])) {
    issues.push({ path: "commands_run", message: "must be an array" });
  } else if (!input["commands_run"].every(isNonEmptyString)) {
    issues.push({
      path: "commands_run",
      message: "each entry must be a non-empty string (the exact command that was run)",
    });
  }

  if (!isVerificationEnvironment(input["environment"])) {
    issues.push({
      path: "environment",
      message:
        "must carry operating_system (non-empty string), runtime_versions " +
        "(object of string version values), and dependency_lock_hash (null or a non-empty string)",
    });
  }

  if (!isVerificationResult(input["result"])) {
    issues.push({
      path: "result",
      message: `must be one of: ${VERIFICATION_RESULTS.join(", ")}`,
    });
  }

  // Cross-field consistency (ticket 08): the result must match the per-criterion
  // status mix. The cardinal rule — "Verification cannot pass if any required
  // acceptance criterion is failed, unverified, or blocked" — is encoded here so
  // the envelope boundary and the orchestrator guard enforce the same split.
  const results = Array.isArray(input["acceptance_criteria_results"])
    ? (input["acceptance_criteria_results"] as AcceptanceCriterionResult[])
    : [];
  const result = input["result"] as VerificationResult | undefined;

  if (result === "passed") {
    if (!allCriteriaPassed(results)) {
      issues.push({
        path: "acceptance_criteria_results",
        message:
          "every required acceptance criterion must be 'passed' when result is 'passed' " +
          "(verification cannot pass if any criterion is failed, unverified, or blocked)",
      });
    }
  }
  if (result === "failed" && !hasCriterionStatus(results, "failed")) {
    issues.push({
      path: "acceptance_criteria_results",
      message:
        "must contain at least one 'failed' criterion when result is 'failed' " +
        "(a product failure is grounded in a failed acceptance criterion)",
    });
  }
  if (result === "blocked") {
    if (hasCriterionStatus(results, "failed")) {
      issues.push({
        path: "acceptance_criteria_results",
        message:
          "must contain no 'failed' criterion when result is 'blocked' (product failures " +
          "resolve via result 'failed', not an environment failure)",
      });
    }
    if (!hasCriterionStatus(results, "not_run") && !hasCriterionStatus(results, "blocked")) {
      issues.push({
        path: "acceptance_criteria_results",
        message:
          "must contain at least one 'not_run' or 'blocked' criterion when result is 'blocked' " +
          "so the environment failure names the criterion the environment prevented",
      });
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    result: {
      commit_sha: input["commit_sha"] as string,
      acceptance_criteria_results:
        input["acceptance_criteria_results"] as AcceptanceCriterionResult[],
      commands_run: input["commands_run"] as string[],
      environment: input["environment"] as VerificationEnvironment,
      result: input["result"] as VerificationResult,
    },
  };
}

export interface BuildAcceptanceCriterionResultInput {
  criterion_id: string;
  status: AcceptanceCriterionStatus;
  evidence_refs?: readonly EvidenceRef[];
  notes: string;
}

export function buildAcceptanceCriterionResult(
  input: BuildAcceptanceCriterionResultInput,
): AcceptanceCriterionResult {
  return {
    criterion_id: input.criterion_id,
    status: input.status,
    evidence_refs: [...(input.evidence_refs ?? [])],
    notes: input.notes,
  };
}

export interface BuildVerificationEnvironmentInput {
  operating_system: string;
  runtime_versions?: Record<string, string>;
  dependency_lock_hash?: string | null;
}

export function buildVerificationEnvironment(
  input: BuildVerificationEnvironmentInput,
): VerificationEnvironment {
  return {
    operating_system: input.operating_system,
    runtime_versions: { ...(input.runtime_versions ?? {}) },
    dependency_lock_hash: input.dependency_lock_hash ?? null,
  };
}

export interface BuildVerificationAnalysisInput {
  commit_sha: string;
  acceptance_criteria_results: readonly AcceptanceCriterionResult[];
  commands_run?: readonly string[];
  environment: VerificationEnvironment;
  result: VerificationResult;
}

export function buildVerificationAnalysis(
  input: BuildVerificationAnalysisInput,
): VerificationAnalysis {
  return {
    commit_sha: input.commit_sha,
    acceptance_criteria_results: [...input.acceptance_criteria_results],
    commands_run: [...(input.commands_run ?? [])],
    environment: input.environment,
    result: input.result,
  };
}