// GitHub tracker dispatch seam — T18 trigger detector (ticket 09 of
// dsf-github-tracker). The T18 transition
// (`ready-for-review` -> `ready-for-verify`) fires when the
// implementation PR (PR-B) has been reviewed `APPROVED` AND actually
// merged. This seam consumes ticket 01's `readPrReviewState` to detect
// the trigger condition, builds the typed `review` envelope the dispatch
// entry feeds into `decide`, and posts the audit Issue comment via
// `gh issue comment` (soft-fail — failure does not abort the transition).
//
// Why a separate seam from `dispatch-t08.ts`: T08 reads PR-A review
// state and routes on APPROVED + merged (spec-side approval), producing
// a `human_gate` envelope driving `ready-to-implement`. T18 reads PR-B
// review state, routes on APPROVED + merged, and produces a `review`
// envelope driving `ready-for-verify`. The branch-delete step T08 owns
// is unnecessary on the T18 path — PR-B is already merged.
//
// PR review rationale is LINKED, NOT COPIED. The reviewer writes their
// rationale on the PR (where it has line context); the Issue comment is
// the audit anchor only — T-number, decision, exact spec/AC versions,
// merge commit SHA, PR URL, PR review URL, and operation_id. Reviewer
// prose never crosses into the audit log via this path; the
// `review_analysis.findings` array is empty (DSF `ReviewFinding`s are
// authored by the Code Review Agent, not by the GH-side review).
//
// Pure types + Zod only — no runtime dependency on LangGraph or Vercel AI
// SDK. The `shellOut` dependency mirrors `intake-fetch.ts` so the cassette
// pattern from `tests/repository-gh.test.ts` and `tests/dispatch-t08.test.ts`
// applies unchanged.
import { z } from "zod";

import {
  readPrReviewState,
  type PrReviewRefusal,
  type PrReviewState,
} from "./repository-gh.ts";
import type { ReviewEnvelope } from "../envelope_impl/schemas.ts";

// Minimal `shellOut` shape the seam needs from the host. Mirrors
// `intake-fetch.ts: FetchDependencies.shellOut` and the GitHub-tracker's
// prior dispatch seams (tickets 02/03/04/07/08).
export interface GhT18ShellOut {
  shellOut: (cmd: string) => Promise<{ stdout: string }>;
}

// Inputs the dispatch entry point passes when probing whether a
// GitHub-tracked ticket at `ready-for-review` should now fire T18.
export interface ProposeT18Options extends GhT18ShellOut {
  readonly issueNumber: number;
  // `owner/repo` form, same shape the GitHub-tracker seams use.
  readonly repo: string;
  // The local ticket path the dispatch entry is driving on.
  readonly ticketPath: string;
  // Exact spec / acceptance-criteria versions the implementer built
  // against (carried from the T06 spec frontmatter through T11).
  readonly specVersion: string;
  readonly acceptanceCriteriaVersion: string;
  // Unique operation id for the dispatch tick (audit anchor).
  readonly operationId: string;
  // The URL of the PR review (e.g. `https://github.com/owner/repo/pull/N#pullrequestreview-M`).
  // Linked on the audit comment, never copied.
  readonly prReviewUrl: string;
}

// Discriminated result the seam returns. Three outcomes mirror the
// `dispatch-t08.ts` shape:
//
//   - `applied`        — T18 envelope built; comment posted (soft-fail).
//   - `no_transition`  — PR-B not in the APPROVED + merged state yet.
//                        The dispatch entry skips the tick. The T17
//                        arm (ticket 08) owns the CHANGES_REQUESTED case.
//   - `refused`        — typed refusal (parse failure, etc.). The
//                        dispatch entry logs and skips the tick.
export type T18TriggerResult =
  | {
      readonly kind: "applied";
      readonly envelope: ReviewEnvelope;
      // The merge commit SHA `gh pr view` returned via `mergeCommit.oid`
      // (the literal SHA the integration branch now carries the implementation on).
      readonly mergeCommitSha: string;
      // The PR URL (audit anchor on the envelope's reason).
      readonly prUrl: string;
      // Soft-fail warnings. Non-empty if a side effect failed; the
      // envelope is still fully populated and the transition still applies.
      readonly warnings: readonly string[];
    }
  | {
      readonly kind: "no_transition";
      readonly reason: PrReviewState;
      readonly prUrl?: string;
    }
  | {
      readonly kind: "refused";
      readonly reason: string;
    };

function prUrlFor(repo: string, issueNumber: number): string {
  return `https://github.com/${repo}/pull/${issueNumber}`;
}

// Posix-style single-quote escape for embedding the body in a single
// shell argument on the `gh issue comment --body '...'` command.
function shellQuoteBody(body: string): string {
  return `'${body.replace(/'/g, `'\\''`)}'`;
}

// The Issue comment body the seam posts. Carries the audit anchor:
// T-number, decision, spec/AC versions, merge commit SHA, PR URL,
// PR review URL, and operation_id. Kept as plain text so humans can
// grep it.
function buildCommentBody(args: {
  readonly transitionId: string;
  readonly decision: string;
  readonly specVersion: string;
  readonly acceptanceCriteriaVersion: string;
  readonly mergeCommitSha: string;
  readonly operationId: string;
  readonly prUrl: string;
  readonly prReviewUrl: string;
}): string {
  return [
    `[${args.transitionId}] ${args.decision}`,
    `spec_version: ${args.specVersion}`,
    `acceptance_criteria_version: ${args.acceptanceCriteriaVersion}`,
    `merge_commit_sha: ${args.mergeCommitSha}`,
    `pr_url: ${args.prUrl}`,
    `pr_review_url: ${args.prReviewUrl}`,
    `operation_id: ${args.operationId}`,
  ].join("\n");
}

// Local Zod schema for the `gh pr view --json mergeCommit,mergedAt` payload
// the seam reads to recover the actual merge commit SHA after `readPrReviewState`
// confirms the trigger condition. Kept narrow on purpose: this seam only
// cares about the merge SHA, not the rest of the review state.
const GhPrMergeCommitSchema = z.object({
  mergeCommit: z.object({
    oid: z.string().min(1),
  }),
  mergedAt: z.string().nullable(),
});

// Async side-effect helper, isolated for soft-fail. Returns `true` on
// success, `false` on swallowed failure.
async function postIssueComment(
  options: ProposeT18Options,
  body: string,
): Promise<boolean> {
  const cmd = `gh issue comment --repo ${options.repo} ${options.issueNumber} --body ${shellQuoteBody(body)}`;
  try {
    await options.shellOut(cmd);
    return true;
  } catch {
    return false;
  }
}

/**
 * The T18 trigger detector and envelope builder. Reads PR-B review state
 * via the injected `shellOut` (reusing ticket 01's `readPrReviewState`),
 * and when the trigger fires (latest non-dismissed review is APPROVED +
 * MERGEABLE + mergedAt !== null), recovers the literal merge commit
 * SHA via `gh pr view --json mergeCommit,mergedAt` and posts the audit
 * Issue comment.
 *
 * Trigger condition (mirrors `readPrReviewState` returning `"approved"`):
 *   - Latest non-dismissed review state === `APPROVED`
 *   - `mergeable === "MERGEABLE"`
 *   - `mergedAt !== null`
 *
 * Returns `{ kind: "applied", envelope, mergeCommitSha, prUrl, warnings }`
 * when the trigger fires. The envelope is the typed `review` envelope
 * the dispatch entry feeds into `decide`:
 *   - `proposed_state: "ready-for-verify"` (T18)
 *   - `current_state_observed: "ready-for-review"`
 *   - `review_analysis.result: "approved"`
 *   - `review_analysis.reviewed_commit_sha: <merge SHA>`
 *   - `review_analysis.findings: []` (GH-side review produces no DSF
 *     `ReviewFinding`s — those live on the PR review where they have
 *     line context, not in the audit log).
 *
 * Side effects are SOFT: a failure on `gh issue comment` is recorded
 * as a `warnings[]` entry but the envelope is still fully populated
 * and the dispatch entry still applies the transition.
 */
export async function dispatchT18FromPrReviewApprovedMerged(
  options: ProposeT18Options,
): Promise<T18TriggerResult> {
  const prUrl = prUrlFor(options.repo, options.issueNumber);

  // Ticket 01's read path: returns the typed review enum (or a typed
  // refusal on parse failure). The trigger condition for T18 is
  // "approved", which the seam already derives from
  // (APPROVED review + MERGEABLE + mergedAt !== null).
  const review = await readPrReviewState(
    options.issueNumber,
    options.repo,
    { shellOut: options.shellOut },
  );

  if (isPrReviewRefusal(review)) {
    return {
      kind: "refused",
      reason: `readPrReviewState refused: ${review.reason}`,
    };
  }
  if (review !== "approved") {
    return {
      kind: "no_transition",
      reason: review,
      prUrl,
    };
  }

  // The trigger fired. Recover the actual merge commit SHA via a
  // focused `gh pr view --json mergeCommit,mergedAt` call (the value
  // `readPrReviewState` returns on "approved" is the enum; the audit
  // anchor needs the literal SHA the integration branch now carries).
  const ghCmd =
    `gh pr view --repo ${options.repo} ` +
    `--json mergeCommit,mergedAt ${options.issueNumber}`;
  const { stdout } = await options.shellOut(ghCmd);
  let parsed;
  try {
    parsed = GhPrMergeCommitSchema.parse(JSON.parse(stdout));
  } catch (err) {
    return {
      kind: "refused",
      reason: `re-read of gh pr view after approval failed: ${(err as Error).message}`,
    };
  }
  if (parsed.mergedAt === null) {
    return {
      kind: "refused",
      reason: `re-read of gh pr view after approval reported mergedAt=null; PR not merged`,
    };
  }
  const mergeCommitSha = parsed.mergeCommit.oid;

  const body = buildCommentBody({
    transitionId: "T18",
    decision: "approve",
    specVersion: options.specVersion,
    acceptanceCriteriaVersion: options.acceptanceCriteriaVersion,
    mergeCommitSha,
    operationId: options.operationId,
    prUrl,
    prReviewUrl: options.prReviewUrl,
  });

  // Side effect — soft-fail.
  const warnings: string[] = [];
  const commentPosted = await postIssueComment(options, body);
  if (!commentPosted) {
    warnings.push(
      `issue comment post failed (T18 audit anchor on ${prUrl}); transition still applies`,
    );
  }

  return {
    kind: "applied",
    envelope: buildReviewEnvelope({
      ticketPath: options.ticketPath,
      operationId: options.operationId,
      specVersion: options.specVersion,
      acceptanceCriteriaVersion: options.acceptanceCriteriaVersion,
      mergeCommitSha,
      prUrl,
      prReviewUrl: options.prReviewUrl,
    }),
    mergeCommitSha,
    prUrl,
    warnings,
  };
}

function buildReviewEnvelope(args: {
  ticketPath: string;
  operationId: string;
  specVersion: string;
  acceptanceCriteriaVersion: string;
  mergeCommitSha: string;
  prUrl: string;
  prReviewUrl: string;
}): ReviewEnvelope {
  const ts = new Date().toISOString();
  const reason =
    `PR-B review approved and merged (T18: ready-for-review -> ready-for-verify). ` +
    `merge_commit_sha=${args.mergeCommitSha}; ` +
    `pr_url=${args.prUrl}; ` +
    `pr_review_url=${args.prReviewUrl}`;
  const base = {
    operation_id: args.operationId,
    ticket_id: args.ticketPath,
    agent: "dsf-gh-t18",
    status: "succeeded" as const,
    proposed_state: "ready-for-verify",
    current_state_observed: "ready-for-review",
    reason,
    output_artifacts: [] as readonly never[],
    evidence_refs: [] as readonly never[],
    warnings: [] as readonly string[],
    errors: [] as readonly string[],
    created_at: ts,
    kind: "review" as const,
    review_analysis: {
      result: "approved" as const,
      reviewed_commit_sha: args.mergeCommitSha,
      findings: [] as readonly never[],
      reason:
        `PR-B review approved and merged at ${args.mergeCommitSha}; ` +
        `pr_review_url=${args.prReviewUrl}`,
    },
  };
  return base as unknown as ReviewEnvelope;
}

// Type guard for `readPrReviewState`'s typed refusal — kept local so the
// file does not import the symbol from a sibling test-helper module.
function isPrReviewRefusal(
  value: PrReviewState | PrReviewRefusal,
): value is PrReviewRefusal {
  return typeof value === "object" && value !== null && "kind" in value;
}