// GitHub tracker dispatch seam — T13 / T14 / T16 detection (ticket 07 —
// l3sf-github-tracker).
//
// Current scope runs CI inline (`lib/ci-runner.ts`) rather than via a remote CI
// service, so the GitHub tracker's view of "PR-B CI" is the same source
// the CI Sub-agent reads: `runCi` against the implementation branch tip,
// classified by `recommendCiAnalysis` from `lib/ci-classification.ts`.
//
// The seam consumes the typed `CiStepResult[]` (already produced by
// `runCi` upstream of the dispatch tick) and routes the transition:
//
//   - `passed`                                       -> T13 (ready-for-ci -> ready-for-review)
//   - `failed`, retry classification                  -> T14 (ready-for-ci -> ready-to-implement)
//   - `failed`, blocked classification                -> awaiting-human-decision (T15 substitute, ADR-0005)
//   - `failed`, security/compliance classification    -> awaiting-human-decision (T16)
//
// The retry / blocked / human-only partitions are the same ones
// `lib/ci-classification.ts` exports via `ciFailureTransition` — this
// seam reuses that vocabulary rather than redefining it.
//
// The dispatch entry returns a discriminated outcome so the caller can
// branch deterministically:
//
//   - `t13_proposed`                              — apply the envelope, post the audit comment
//   - `t14_proposed`                              — apply the envelope, post the audit comment
//   - `awaiting_human_decision_proposed`          — apply the envelope (T16 or T15-substitute), post the audit comment
//
// All three branches produce a typed `ci` envelope the orchestrator's
// `decide()` step-9f guard accepts (proposed_state matches the route;
// ci_analysis passes the schema's cross-field consistency check).
//
// Side effects are SOFT: a failure on `gh issue comment` is recorded as
// a `warnings[]` entry but the envelope is still fully populated and the
// dispatch entry still applies the transition. Mirrors the T06 / T08
// audit-anchor post-failure contract.
//
// Pure types + Zod only — no runtime dependency on LangGraph or Vercel AI
// SDK. The `shellOut` dependency mirrors `intake-fetch.ts: FetchDependencies.shellOut`.
import { randomUUID } from "node:crypto";

import {
  recommendCiAnalysis,
  ciFailureTransition,
  type CiAnalysis,
  type CiStepResult,
} from "../../ci-classification.ts";
import type { CiEnvelope, HumanGateEnvelope } from "../envelope_impl/schemas.ts";
import type { OutputArtifact } from "../envelope_impl/schemas.ts";
import { postGhIssueComment } from "./github-tracker-comment.ts";

// Minimal `shellOut` shape the seam needs from the host. Mirrors
// `intake-fetch.ts: FetchDependencies.shellOut` and the GitHub-tracker's
// prior dispatch seams (tickets 02/03/04/06).
export interface GhT13ShellOut {
  shellOut: (cmd: string) => Promise<{ stdout: string }>;
}

// Inputs the dispatch entry point passes when probing whether a
// GitHub-tracked ticket at `ready-for-ci` should fire T13 / T14 / T16.
// `steps` is the `CiStepResult[]` already produced by `runCi` upstream
// of the dispatch tick — the seam does NOT spawn the CI recipe again;
// the caller passes the captured results.
export interface ProposeT13Options extends GhT13ShellOut {
  readonly issueNumber: number;
  // `owner/repo` form, same shape the GitHub-tracker seams use.
  readonly repo: string;
  // The local ticket path the dispatch entry is driving on.
  readonly ticketPath: string;
  // The implementation commit SHA the audit comment records (the
  // PR-B head SHA). Mirrors the T08 merge-commit-SHA contract.
  readonly commitSha: string;
  // Exact spec / acceptance-criteria versions the implementer built
  // against (carried from the T06 spec frontmatter through T11).
  readonly specVersion: string;
  readonly acceptanceCriteriaVersion: string;
  // Unique operation id for the dispatch tick (audit anchor).
  readonly operationId: string;
  // The CI step results the inline CI run produced for this tick.
  readonly steps: readonly CiStepResult[];
}

// The three-way dispatch outcome the seam returns. Mirrors the T08
// outcome shape (a discriminated union of `applied` variants), extended
// for the GitHub tracker's three routes.
export type T13TriggerResult =
  | {
      readonly kind: "t13_proposed";
      readonly envelope: CiEnvelope;
      // The body the caller passes to `gh issue comment <n> --body <body>`.
      readonly commentBody: string;
      // Soft-fail warnings. Non-empty if the audit-anchor post failed;
      // the envelope is still fully populated and the transition still
      // applies.
      readonly warnings: readonly string[];
    }
  | {
      readonly kind: "t14_proposed";
      readonly envelope: CiEnvelope;
      readonly commentBody: string;
      readonly warnings: readonly string[];
    }
  | {
      readonly kind: "awaiting_human_decision_proposed";
      // T15-substitute (current scope, ADR-0005) or T16 — the discriminated
      // envelope varies by route so the audit comment can distinguish.
      readonly envelope: HumanGateEnvelope;
      readonly commentBody: string;
      readonly warnings: readonly string[];
      // The transition the dispatch entry should surface in the audit
      // trail: T16 for security/compliance, T15 for the others.
      readonly transitionId: "T16" | "T15-substitute";
    };

// (Migration note: ticket 11 migrated the inline `shellQuoteBody`
// helper + the `postIssueComment` wrapper below to the shared
// `postGhIssueComment` seam in `github-tracker-comment.ts`.)

// Map the route to a human-readable decision label for the audit comment.
function decisionLabelFor(
  kind: "t13_proposed" | "t14_proposed" | "awaiting_human_decision_proposed",
  failureClassification: CiAnalysis["failure_classification"],
): string {
  if (kind === "t13_proposed") return "ci_passed";
  if (kind === "t14_proposed") return "iterate";
  // Awaiting-human-decision: security/compliance routes via T16; the
  // blocked-class routes use the T15-substitute (current scope, ADR-0005).
  if (failureClassification === "security/compliance") return "human_decision_required";
  return "free_form_decision";
}

function transitionIdForRoute(
  analysis: CiAnalysis,
): "T13" | "T14" | "T16" | "T15-substitute" {
  if (analysis.result === "passed") return "T13";
  const route = ciFailureTransition(analysis.failure_classification as never);
  // ciFailureTransition returns "T14" | "T15" | "T16". Current scope routes
  // T15 to awaiting-human-decision (the substitute for the `blocked` state
  // per ADR-0005) — the dispatch entry handles the substitution; the seam
  // reports T15-substitute so the audit log can disambiguate.
  if (route === "T15") return "T15-substitute";
  return route;
}

function buildAuditCommentBody(args: {
  transitionId: string;
  decision: string;
  commitSha: string;
  specVersion: string;
  acceptanceCriteriaVersion: string;
  operationId: string;
  failingStepNames?: readonly string[];
  failureClassification?: string | null;
  failureReason?: string;
}): string {
  const lines = [
    `## ${args.transitionId} — CI dispatch outcome`,
    ``,
    `- transition: ${args.transitionId}`,
    `- decision: ${args.decision}`,
    `- commit_sha: ${args.commitSha}`,
    `- spec_version: ${args.specVersion}`,
    `- acceptance_criteria_version: ${args.acceptanceCriteriaVersion}`,
    `- operation_id: ${args.operationId}`,
  ];
  if (args.failureClassification !== undefined && args.failureClassification !== null) {
    lines.push(`- failure_classification: ${args.failureClassification}`);
  }
  if (args.failingStepNames !== undefined && args.failingStepNames.length > 0) {
    lines.push(`- failing_steps: ${args.failingStepNames.join(", ")}`);
  }
  if (args.failureReason !== undefined) {
    lines.push(`- reason: ${args.failureReason}`);
  }
  return lines.join("\n");
}

const CI_TEST_REPORT_ARTIFACT_ID = "ci-test-report";
const CI_BUILD_LOG_ARTIFACT_ID = "ci-build-log";

function buildCiOutputArtifacts(createdAt: string): OutputArtifact[] {
  return [
    {
      artifact_id: CI_TEST_REPORT_ARTIFACT_ID,
      type: "test-report",
      uri: "inline://ci-test-report",
      content_sha256: "ci-run",
      created_at: createdAt,
    },
    {
      artifact_id: CI_BUILD_LOG_ARTIFACT_ID,
      type: "build-log",
      uri: "inline://ci-build-log",
      content_sha256: "ci-run",
      created_at: createdAt,
    },
  ];
}

// Async side-effect helper was migrated to the shared
// `postGhIssueComment` seam in `github-tracker-comment.ts` (ticket 11).

// Collect the names of every failing step so the T14 audit comment can
// surface them. The classifier only uses the first failing step for
// routing; the audit anchor is the full set.
function failingStepNames(steps: readonly CiStepResult[]): string[] {
  return steps.filter((s) => !s.ok).map((s) => s.name);
}

/**
 * The T13 / T14 / T16 dispatch entry. Consumes the `CiStepResult[]` the
 * inline CI run produced for this tick, classifies the result via the
 * shared `recommendCiAnalysis` + `ciFailureTransition` vocabulary, and
 * proposes a typed envelope for the matching route.
 *
 * Returns `t13_proposed` / `t14_proposed` / `awaiting_human_decision_proposed`
 * so the caller can branch deterministically. The audit-anchor post is
 * SOFT — a failure on `gh issue comment` is recorded as a warning; the
 * envelope is still fully populated.
 */
export async function dispatchT13FromInlineCi(
  options: ProposeT13Options,
): Promise<T13TriggerResult> {
  const ts = new Date().toISOString();

  // Classify via the shared vocabulary — same classifier the CI Sub-agent
  // uses. `recommendCiAnalysis` enforces the `result` / `failure_classification`
  // cross-field consistency (passed => null classification, failed =>
  // non-null classification).
  const analysis = recommendCiAnalysis([...options.steps]);
  const transitionId = transitionIdForRoute(analysis);

  if (transitionId === "T13") {
    const envelope = buildT13Envelope({
      ticketPath: options.ticketPath,
      operationId: options.operationId,
      analysis,
      createdAt: ts,
    });
    const commentBody = buildAuditCommentBody({
      transitionId: "T13",
      decision: "ci_passed",
      commitSha: options.commitSha,
      specVersion: options.specVersion,
      acceptanceCriteriaVersion: options.acceptanceCriteriaVersion,
      operationId: options.operationId,
      failureReason: analysis.reason,
    });
    const warnings: string[] = [];
    const commentResult = await postGhIssueComment({
      issueNumber: options.issueNumber,
      repo: options.repo,
      body: commentBody,
      shellOut: options.shellOut,
    });
    if (!commentResult.ok) {
      warnings.push(
        `issue comment post failed (T13 audit anchor); transition still applies`,
      );
    }
    return { kind: "t13_proposed", envelope, commentBody, warnings };
  }

  if (transitionId === "T14") {
    const envelope = buildT13Envelope({
      ticketPath: options.ticketPath,
      operationId: options.operationId,
      analysis,
      createdAt: ts,
    });
    const commentBody = buildAuditCommentBody({
      transitionId: "T14",
      decision: "iterate",
      commitSha: options.commitSha,
      specVersion: options.specVersion,
      acceptanceCriteriaVersion: options.acceptanceCriteriaVersion,
      operationId: options.operationId,
      failureClassification: analysis.failure_classification,
      failingStepNames: failingStepNames(options.steps),
      failureReason: analysis.reason,
    });
    const warnings: string[] = [];
    const commentResult = await postGhIssueComment({
      issueNumber: options.issueNumber,
      repo: options.repo,
      body: commentBody,
      shellOut: options.shellOut,
    });
    if (!commentResult.ok) {
      warnings.push(
        `issue comment post failed (T14 audit anchor); transition still applies`,
      );
    }
    return { kind: "t14_proposed", envelope, commentBody, warnings };
  }

  // T16 (security/compliance) or T15-substitute (infrastructure / dependency /
  // flaky-indeterminate). Current scope routes both to awaiting-human-decision;
  // the audit comment distinguishes via `transitionId`.
  const envelope = buildAwaitingHumanDecisionEnvelope({
    ticketPath: options.ticketPath,
    operationId: options.operationId,
    analysis,
    transitionId,
    createdAt: ts,
  });
  const commentBody = buildAuditCommentBody({
    transitionId,
    decision: decisionLabelFor(
      "awaiting_human_decision_proposed",
      analysis.failure_classification,
    ),
    commitSha: options.commitSha,
    specVersion: options.specVersion,
    acceptanceCriteriaVersion: options.acceptanceCriteriaVersion,
    operationId: options.operationId,
    failureClassification: analysis.failure_classification,
    failingStepNames: failingStepNames(options.steps),
    failureReason: analysis.reason,
  });
  const warnings: string[] = [];
  const commentResult = await postGhIssueComment({
    issueNumber: options.issueNumber,
    repo: options.repo,
    body: commentBody,
    shellOut: options.shellOut,
  });
  if (!commentResult.ok) {
    warnings.push(
      `issue comment post failed (${transitionId} audit anchor); transition still applies`,
    );
  }
  return {
    kind: "awaiting_human_decision_proposed",
    envelope,
    commentBody,
    warnings,
    transitionId,
  };
}

// Pure envelope builder for the T13 / T14 paths. The envelope's `kind` is
// `ci`; the `ci_analysis` block is the typed `CiAnalysis` from the
// classifier. The dispatch entry validates via the canonical schema
// before consumption (cross-field consistency is the schema's contract).
function buildT13Envelope(args: {
  ticketPath: string;
  operationId: string;
  analysis: CiAnalysis;
  createdAt: string;
}): CiEnvelope {
  const artifacts = buildCiOutputArtifacts(args.createdAt);
  const base = {
    operation_id: args.operationId,
    ticket_id: args.ticketPath,
    agent: "l3sf-gh-t13",
    // T13 is success ("succeeded"); T14 is failure-driven but still
    // produces a fully-formed envelope (the failure itself is data, not
    // an agent-status failure).
    status: "succeeded" as const,
    // proposed_state mirrors the route the dispatch entry chose. The
    // orchestrator's step-9f guard re-validates the proposed transition
    // against the failure classification so a mislabeled envelope is
    // rejected.
    proposed_state: args.analysis.result === "passed" ? "ready-for-review" : "ready-to-implement",
    current_state_observed: "ready-for-ci",
    reason: args.analysis.reason,
    output_artifacts: artifacts,
    evidence_refs: [
      { artifact_id: CI_TEST_REPORT_ARTIFACT_ID },
      { artifact_id: CI_BUILD_LOG_ARTIFACT_ID },
    ],
    warnings: [] as readonly string[],
    errors: [] as readonly string[],
    created_at: args.createdAt,
    kind: "ci" as const,
    ci_analysis: args.analysis,
  };
  return base as unknown as CiEnvelope;
}

// Pure envelope builder for the T16 / T15-substitute routes. The
// envelope is a `human_gate` envelope so the orchestrator's answer-gate
// handler can route it; `refine_approval.decision` is `free_form_decision`
// (T15-substitute) or `human_decision_required` (T16), and the
// `rationale` carries the CI failure detail.
function buildAwaitingHumanDecisionEnvelope(args: {
  ticketPath: string;
  operationId: string;
  analysis: CiAnalysis;
  transitionId: "T16" | "T15-substitute";
  createdAt: string;
}): HumanGateEnvelope {
  const decision =
    args.transitionId === "T16" ? "human_decision_required" : "free_form_decision";
  const ts = args.createdAt;
  return {
    kind: "human_gate",
    operation_id: args.operationId,
    ticket_id: args.ticketPath,
    agent: "l3sf-gh-t13",
    status: "succeeded",
    proposed_state: "awaiting-human-decision",
    current_state_observed: "ready-for-ci",
    reason:
      `CI dispatch: ${args.transitionId} via inline CI result ` +
      `(${args.analysis.failure_classification ?? "unknown"}); ${args.analysis.reason}`,
    output_artifacts: buildCiOutputArtifacts(ts),
    evidence_refs: [
      { artifact_id: CI_TEST_REPORT_ARTIFACT_ID },
      { artifact_id: CI_BUILD_LOG_ARTIFACT_ID },
    ],
    warnings: [],
    errors: [],
    created_at: ts,
    refine_approval: {
      decision,
      spec_version: "",
      acceptance_criteria_version: "",
      rationale:
        `${args.transitionId}: CI failure classification=${args.analysis.failure_classification ?? "unknown"}; ` +
        `reason=${args.analysis.reason}`,
    },
  } as HumanGateEnvelope;
}