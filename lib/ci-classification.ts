// CI failure classification and inline-CI routing (spec ID #13, #29; ticket 06).
//
// Phase 1 stubs CI inline: the Orchestrator runs static checks and tests
// directly via `bash` (lib/ci-runner.ts) instead of a remote CI service. This
// module is the shared vocabulary for that result:
//
//   - `CI_FAILURE_CLASSIFICATIONS` — the seven categories a failed CI run is
//     classified into (implementation, test, static-analysis,
//     security/compliance, infrastructure, dependency, flaky/indeterminate).
//   - `CI_RETRY_CLASSIFICATIONS` — reproducible failures the Implement
//     Sub-agent can fix in the same scope; these return the ticket to
//     `ready-to-implement` via T14.
//   - `CI_HUMAN_CLASSIFICATIONS` — infrastructure/policy failures that no
//     implementation pass can fix while staying in scope; these advance the
//     ticket to `blocked` via T15 (Phase 2: infrastructure failures now land
//     in the `blocked` state rather than the Phase 1 `awaiting-human-decision`
//     substitute, per ADR-0005).
//   - `classifyCiSteps` — the deterministic classifier: when all steps pass the
//     result is `passed`; otherwise the FIRST failing step's `kind` decides the
//     classification, except unspawnable commands (and missing commands, exit
//     127) which are always `infrastructure` because no code fix can help.
//   - `validateCiAnalysis` / `buildCiAnalysis` — the `CiAnalysis` envelope
//     block the Orchestrator fills when it records the CI result, mirroring the
//     `TriageAnalysis`/`RefineAnalysis` blocks on the Sub-agent envelopes.
export const CI_RESULTS = ["passed", "failed"] as const;

export type CiResult = (typeof CI_RESULTS)[number];

export const CI_FAILURE_CLASSIFICATIONS = [
  "implementation",
  "test",
  "static-analysis",
  "security/compliance",
  "infrastructure",
  "dependency",
  "flaky/indeterminate",
] as const;

export type CiFailureClassification = (typeof CI_FAILURE_CLASSIFICATIONS)[number];

// Failures that reproduce reliably and are fixable by an Implement pass in the
// approved scope. They route back to `ready-to-implement` (T14).
export const CI_RETRY_CLASSIFICATIONS: readonly CiFailureClassification[] = [
  "implementation",
  "test",
  "static-analysis",
];

// Failures that cannot be fixed by an in-scope implementation pass: they are
// environmental, policy, or indeterminate. They route to `blocked` (T15) in
// Phase 2. Phase 1 routed these to `awaiting-human-decision` (T16) as the
// stand-in for the deferred `blocked` transition.
export const CI_BLOCKED_CLASSIFICATIONS: readonly CiFailureClassification[] = [
  "infrastructure",
  "dependency",
  "flaky/indeterminate",
];

// Failures that require a human decision but do not block the ticket:
// security/compliance issues stay in the main flow via T16.
export const CI_HUMAN_CLASSIFICATIONS: readonly CiFailureClassification[] = [
  "security/compliance",
];

// One executed CI step. `kind` is the classification a failure of this step is
// attributed to (the Orchestrator tags each step when it builds the CI recipe,
// e.g. typecheck -> static-analysis, tests -> test, install -> dependency).
export interface CiStepResult {
  name: string;
  command: string;
  kind: CiFailureClassification;
  ok: boolean;
  // null when the command could not be spawned at all (infrastructure).
  exit_code: number | null;
  stdout: string;
  stderr: string;
  duration_ms: number;
}

export interface CiAnalysis {
  result: CiResult;
  // null exactly when `result` is `passed`.
  failure_classification: CiFailureClassification | null;
  reason: string;
  steps: CiStepResult[];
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

function isNumberOrNull(v: unknown): v is number | null {
  return v === null || typeof v === "number";
}

export function isCiResult(v: unknown): v is CiResult {
  return (CI_RESULTS as readonly unknown[]).includes(v);
}

export function isCiFailureClassification(
  v: unknown,
): v is CiFailureClassification {
  return (CI_FAILURE_CLASSIFICATIONS as readonly unknown[]).includes(v);
}

export function isRetryableCiFailure(
  classification: CiFailureClassification,
): boolean {
  return (CI_RETRY_CLASSIFICATIONS as readonly string[]).includes(
    classification,
  );
}

export function isBlockedCiFailure(
  classification: CiFailureClassification,
): boolean {
  return (CI_BLOCKED_CLASSIFICATIONS as readonly string[]).includes(
    classification,
  );
}

export function isHumanDecisionCiFailure(
  classification: CiFailureClassification,
): boolean {
  return (CI_HUMAN_CLASSIFICATIONS as readonly string[]).includes(
    classification,
  );
}

// The routing the Orchestrator applies: a retryable failure returns the ticket
// to the Implement Sub-agent (T14), an infrastructure/dependency/flake failure
// blocks the ticket (T15), and a security/compliance failure asks for a human
// decision (T16).
export function ciFailureTransition(
  classification: CiFailureClassification,
): "T14" | "T15" | "T16" {
  if (isRetryableCiFailure(classification)) return "T14";
  if (isBlockedCiFailure(classification)) return "T15";
  return "T16";
}

// True when the classification is a legal routing partner for the transition.
// Used by the step-9f guard in orchestrator-decide.ts so a mislabeled envelope
// (e.g. infrastructure classified as a T14 reproducible failure) is rejected.
export function classificationFitsTransition(
  classification: CiFailureClassification,
  transitionId: string,
): boolean {
  if (transitionId === "T14") return isRetryableCiFailure(classification);
  if (transitionId === "T15") return isBlockedCiFailure(classification);
  if (transitionId === "T16") return isHumanDecisionCiFailure(classification);
  return false;
}

export interface ClassifyOptions {
  // Set when the failing step(s) passed on a rerun, making the failure
  // indeterminate rather than attributable to the code.
  flakeDetected?: boolean;
}

export interface CiClassification {
  result: CiResult;
  classification: CiFailureClassification | null;
  reason: string;
}

const COMMAND_NOT_FOUND = /not found|no such file/i;

// Environment-class error patterns: messages that mean "the toolchain is
// missing or unconfigured", not "the code is wrong". They override the
// step's `kind` (e.g. `static-analysis`) and route to `infrastructure` (T16,
// awaiting-human-decision) because no in-scope implementation pass can fix a
// missing node_modules, an undeclared `@types/X`, or a tool that's not on
// PATH. The DSF gate blocks `npm install` so an Implement Sub-agent cannot
// recover from these — they need a human to adjust the environment. The
// run17 implement stderr ("Typecheck requires node_modules to be installed;
// the DSF gate blocks npm install commands") is the canonical example.
const ENV_CLASS_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
  {
    pattern: /error TS2307: Cannot find module ['"][^'"]+['"]/,
    reason: "TypeScript cannot resolve a module — package not installed",
  },
  {
    pattern: /error TS2688: Cannot find type definition file for ['"][^'"]+['"]/,
    reason: "TypeScript cannot find a type declaration — @types package not installed",
  },
  {
    pattern: /Cannot find name ['"](?:process|Buffer|console|global|require|module|exports|__dirname|__filename)['"]/,
    reason: "Node.js globals unavailable — @types/node not installed",
  },
  {
    pattern: /MODULE_NOT_FOUND/,
    reason: "Node.js module not found — package not installed",
  },
  {
    pattern: /(?:Error: )?Cannot find module ['"][^'"]+['"]/,
    reason: "Node.js module not found — package not installed",
  },
  {
    pattern: /Cannot find package ['"][^'"]+['"]/,
    reason: "package not installed in node_modules",
  },
  {
    pattern: /node_modules\/[^/\s]+: not found/i,
    reason: "a node_modules binary is missing",
  },
];

function envClassFromStepOutput(stderr: string, stdout: string): string | null {
  const combined = `${stderr}\n${stdout}`;
  for (const { pattern, reason } of ENV_CLASS_PATTERNS) {
    if (pattern.test(combined)) return reason;
  }
  return null;
}

// The deterministic classifier. All steps passing -> `passed`. Otherwise the
// first failing step's `kind` is the classification, with unconditional
// infrastructure exceptions: a command that could not even be spawned, a
// missing command (exit 127), OR a step whose stderr/stdout shows a known
// environment-class error pattern (ticket 26 — missing node_modules, missing
// @types, etc.). The first two could always be fixed by an in-scope
// implementation pass were one available; the third cannot, because the DSF
// gate blocks `npm install`.
export function classifyCiSteps(
  steps: readonly CiStepResult[],
  opts: ClassifyOptions = {},
): CiClassification {
  if (opts.flakeDetected) {
    return {
      result: "failed",
      classification: "flaky/indeterminate",
      reason:
        "the failure did not reproduce on rerun; classified flaky/indeterminate " +
        "so a human decides whether to re-run CI",
    };
  }

  if (steps.length === 0) {
    return {
      result: "failed",
      classification: "infrastructure",
      reason: "no CI steps were defined, so nothing was validated; classified infrastructure",
    };
  }

  if (steps.every((s) => s.ok)) {
    return {
      result: "passed",
      classification: null,
      reason: `all ${steps.length} CI step(s) passed`,
    };
  }

  const unspawned = steps.find((s) => !s.ok && s.exit_code === null);
  if (unspawned !== undefined) {
    const stderrLine = unspawned.stderr.trim().split("\n")[0] ?? "";
    return {
      result: "failed",
      classification: "infrastructure",
      reason:
        `step '${unspawned.name}' could not be spawned: ${stderrLine || "unknown error"}; ` +
        "classified infrastructure because the environment could not run the check",
    };
  }

  const firstFailing = steps.find((s) => !s.ok);
  if (
    firstFailing !== undefined &&
    firstFailing.exit_code === 127 &&
    COMMAND_NOT_FOUND.test(firstFailing.stderr)
  ) {
    return {
      result: "failed",
      classification: "infrastructure",
      reason:
        `step '${firstFailing.name}' failed to start: command not found ` +
        `(exit 127); classified infrastructure because a required tool is missing`,
    };
  }

  // Environment-class override (ticket 26): the step spawned successfully but
  // its output matches a known environment error pattern. The step's nominal
  // `kind` (e.g. `static-analysis` for `npx tsc`) would route T14 (retry),
  // but the Implement Sub-agent cannot recover — the DSF gate blocks the
  // environment fix. Route T16 instead so a human decides.
  if (firstFailing !== undefined) {
    const envReason = envClassFromStepOutput(firstFailing.stderr, firstFailing.stdout);
    if (envReason !== null) {
      return {
        result: "failed",
        classification: "infrastructure",
        reason:
          `step '${firstFailing.name}' failed with an environment-class error: ${envReason}; ` +
          "classified infrastructure because no in-scope implementation pass can fix a missing dependency",
      };
    }
  }

  if (firstFailing !== undefined) {
    return {
      result: "failed",
      classification: firstFailing.kind,
      reason:
        `step '${firstFailing.name}' (kind: ${firstFailing.kind}) failed ` +
        `with exit code ${firstFailing.exit_code}; classified ${firstFailing.kind}`,
    };
  }

  // Defensive fallback: unreachable given the guards above.
  return {
    result: "failed",
    classification: "flaky/indeterminate",
    reason: "failure present but no failing step recorded; classified flaky/indeterminate",
  };
}

export function buildCiAnalysis(input: {
  result: CiResult;
  failure_classification?: CiFailureClassification | null;
  reason: string;
  steps: readonly CiStepResult[];
}): CiAnalysis {
  return {
    result: input.result,
    failure_classification: input.failure_classification ?? null,
    reason: input.reason,
    steps: [...input.steps],
  };
}

// Convenience for the Orchestrator: classify live step results and build the
// CiAnalysis block in one call.
export function recommendCiAnalysis(
  steps: readonly CiStepResult[],
  opts: ClassifyOptions = {},
): CiAnalysis {
  const c = classifyCiSteps(steps, opts);
  return buildCiAnalysis({
    result: c.result,
    failure_classification: c.classification,
    reason: c.reason,
    steps,
  });
}

function isCiStepResult(v: unknown): v is CiStepResult {
  if (!isObject(v)) return false;
  if (!isNonEmptyString(v["name"])) return false;
  if (!isNonEmptyString(v["command"])) return false;
  if (!isCiFailureClassification(v["kind"])) return false;
  if (typeof v["ok"] !== "boolean") return false;
  if (!isNumberOrNull(v["exit_code"])) return false;
  if (typeof v["stdout"] !== "string") return false;
  if (typeof v["stderr"] !== "string") return false;
  if (typeof v["duration_ms"] !== "number") return false;
  return true;
}

export function validateCiAnalysis(input: unknown): ValidationResult<CiAnalysis> {
  const issues: ValidationIssue[] = [];

  if (!isObject(input)) {
    return {
      ok: false,
      issues: [{ path: "$", message: "ci_analysis must be an object" }],
    };
  }

  if (!isCiResult(input["result"])) {
    issues.push({
      path: "result",
      message: `must be one of: ${CI_RESULTS.join(", ")}`,
    });
  }

  if (
    input["failure_classification"] !== null &&
    !isCiFailureClassification(input["failure_classification"])
  ) {
    issues.push({
      path: "failure_classification",
      message: `when not null, must be one of: ${CI_FAILURE_CLASSIFICATIONS.join(", ")}`,
    });
  }

  if (!isNonEmptyString(input["reason"])) {
    issues.push({
      path: "reason",
      message: "must be a non-empty string",
    });
  }

  if (!Array.isArray(input["steps"])) {
    issues.push({ path: "steps", message: "must be an array" });
  } else if (!input["steps"].every(isCiStepResult)) {
    issues.push({
      path: "steps",
      message:
        "each entry must have name (non-empty string), command (non-empty string), kind (one of the CI failure classifications), ok (boolean), exit_code (number or null), stdout (string), stderr (string), and duration_ms (number)",
    });
  }

  // Cross-field consistency: a passed run never names a classification, and a
  // failed run always does (so the classifier's decision is on the record).
  if (input["result"] === "passed" && input["failure_classification"] !== null) {
    issues.push({
      path: "failure_classification",
      message: "must be null when result is 'passed'",
    });
  }
  if (input["result"] === "failed" && input["failure_classification"] === null) {
    issues.push({
      path: "failure_classification",
      message: "must be a classification when result is 'failed'",
    });
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    result: {
      result: input["result"] as CiResult,
      failure_classification:
        input["failure_classification"] as CiFailureClassification | null,
      reason: input["reason"] as string,
      steps: input["steps"] as CiStepResult[],
    },
  };
}