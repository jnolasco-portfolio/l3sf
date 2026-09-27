// GitHub tracker dispatch seam — T08 trigger detector (ticket 02 of
// dsf-github-tracker). The T08 transition
// (`spec-awaiting-human` -> `ready-to-implement`) fires when the spec PR
// (PR-A) has been approved AND actually merged. This seam consumes
// ticket 01's `readPrReviewState` to detect the trigger condition, builds
// the typed `human_gate` envelope the dispatch entry feeds into `decide`,
// posts the audit Issue comment via `gh issue comment`, and auto-deletes
// the spec branch via `git push origin --delete` (soft-fail — neither
// side-effect failure may abort the transition).
//
// Pure types + Zod only — no runtime dependency on LangGraph or Vercel AI
// SDK. The `shellOut` dependency mirrors `intake-fetch.ts` so the cassette
// pattern from `tests/intake-fetch.test.ts` and `repository-gh.test.ts`
// applies unchanged.
import { z } from "zod";

import {
  readPrReviewState,
  type PrReviewRefusal,
  type PrReviewState,
} from "./repository-gh.ts";
import type { HumanGateEnvelope } from "../envelope_impl/schemas.ts";

// Minimal `shellOut` shape the seam needs from the host. Mirrors
// `intake-fetch.ts: FetchDependencies.shellOut`.
export interface GhShellOut {
  shellOut: (cmd: string) => Promise<{ stdout: string }>;
}

// Inputs the dispatch entry point passes when probing whether a
// GitHub-tracked ticket at `spec-awaiting-human` should now fire T08.
export interface ProposeT08Options extends GhShellOut {
  readonly issueNumber: number;
  // `owner/repo` form, same shape `readPrReviewState` consumes.
  readonly root: string;
  // Exact spec / acceptance-criteria versions the spec PR approved
  // (carried from the T06 ticket frontmatter through refine-spec).
  readonly specVersion: string;
  readonly acceptanceCriteriaVersion: string;
  // Unique operation id for the dispatch tick (audit anchor).
  readonly operationId: string;
  // The local ticket path the dispatch entry is driving on.
  readonly ticketPath: string;
  // The spec branch the Refine Sub-agent created on T06 — auto-deleted
  // after T08 lands (the implementation branch T11 cuts is different).
  readonly specBranch: string;
}

// Discriminated result the seam returns. Three outcomes:
//   - `applied`         — T08 envelope built; comment posted + branch deleted
//                         (each soft-fail recorded as a warning).
//   - `not_applicable`  — PR not in the approved + MERGEABLE + mergedAt
//                         tuple yet. The dispatch entry skips the tick.
//   - `refused`         — typed refusal (parse failure, etc.). The
//                         dispatch entry logs and skips the tick.
export type T08TriggerResult =
  | {
      readonly kind: "applied";
      readonly envelope: HumanGateEnvelope;
      // The merge commit SHA `gh pr view` returned via `mergeCommit.oid`
      // (the actual SHA the integration branch now carries the spec on).
      readonly mergeCommitSha: string;
      // The PR URL (audit anchor on the envelope).
      readonly prUrl: string;
      // Soft-fail warnings. Non-empty if a side effect failed; the
      // envelope is still fully populated and the transition still applies.
      readonly warnings: readonly string[];
    }
  | {
      readonly kind: "not_applicable";
      readonly reason: string;
      readonly prUrl?: string;
    }
  | {
      readonly kind: "refused";
      readonly reason: string;
    };

function prUrlFor(root: string, issueNumber: number): string {
  return `https://github.com/${root}/pull/${issueNumber}`;
}

// Posix-style single-quote escape for embedding the body in a single
// shell argument on the `gh issue comment --body '...'` command.
function shellQuoteBody(body: string): string {
  return `'${body.replace(/'/g, `'\\''`)}'`;
}

// The Issue comment body the seam posts. Carries the audit anchor:
// T-number, decision, spec/AC versions, merge SHA, operation_id, and the
// PR URL. Kept as plain text so humans can grep it.
function buildCommentBody(args: {
  readonly transitionId: string;
  readonly decision: string;
  readonly specVersion: string;
  readonly acceptanceCriteriaVersion: string;
  readonly mergeCommitSha: string;
  readonly operationId: string;
  readonly prUrl: string;
  readonly specBranch: string;
}): string {
  return [
    `[${args.transitionId}] ${args.decision}`,
    `spec_version: ${args.specVersion}`,
    `acceptance_criteria_version: ${args.acceptanceCriteriaVersion}`,
    `merge_commit_sha: ${args.mergeCommitSha}`,
    `pr_url: ${args.prUrl}`,
    `spec_branch: ${args.specBranch}`,
    `operation_id: ${args.operationId}`,
  ].join("\n");
}

function makeApprovalArtifact(approvalId: string) {
  return {
    artifact_id: approvalId,
    type: "approval" as const,
    created_at: new Date().toISOString(),
  };
}

// Async side-effect helpers, each isolated for soft-fail. Returns `true`
// on success, `false` on swallowed failure. The caller builds the
// warning text from the returned boolean.

async function postIssueComment(
  options: ProposeT08Options,
  body: string,
): Promise<boolean> {
  const cmd = `gh issue comment --repo ${options.root} ${options.issueNumber} --body ${shellQuoteBody(body)}`;
  try {
    await options.shellOut(cmd);
    return true;
  } catch {
    return false;
  }
}

async function deleteSpecBranch(
  options: ProposeT08Options,
): Promise<boolean> {
  const cmd = `git push origin --delete ${options.specBranch}`;
  try {
    await options.shellOut(cmd);
    return true;
  } catch {
    return false;
  }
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

/**
 * The T08 trigger detector and envelope builder. Reads PR review state via
 * the injected `shellOut` (reusing ticket 01's `readPrReviewState`), and
 * when the trigger fires, posts the audit Issue comment + auto-deletes the
 * spec branch.
 *
 * Trigger condition (mirrors `readPrReviewState` returning `"approved"`):
 *   - Latest non-dismissed review state === `APPROVED`
 *   - `mergeable === "MERGEABLE"`
 *   - `mergedAt !== null`
 *
 * Returns `{ kind: "applied", envelope, mergeCommitSha, prUrl, warnings }`
 * when the trigger fires. The envelope is the typed `human_gate` envelope
 * the dispatch entry feeds into `decideTransition`:
 *   - `proposed_state: "ready-to-implement"`
 *   - `current_state_observed: "spec-awaiting-human"`
 *   - `refine_approval.decision: "approve_refinement"`
 *   - `refine_approval.spec_version` / `acceptance_criteria_version`
 *   - `output_artifacts[0].type: "approval"` (step 8 of `decideTransition`
 *     requires an approval artifact for human-gate transitions).
 *
 * Side effects are SOFT: a failure on either `gh issue comment` or
 * `git push origin --delete` is recorded as a `warnings[]` entry but the
 * envelope is still fully populated and the dispatch entry still applies
 * the transition.
 */
export async function proposeT08TransitionFromPrMerged(
  options: ProposeT08Options,
): Promise<T08TriggerResult> {
  const prUrl = prUrlFor(options.root, options.issueNumber);

  // Ticket 01's read path: returns the typed review enum (or a typed
  // refusal on parse failure). The trigger condition for T08 is
  // "approved", which the seam already derives from
  // (APPROVED review + MERGEABLE + mergedAt !== null).
  const review = await readPrReviewState(
    options.issueNumber,
    options.root,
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
      kind: "not_applicable",
      reason: `pr_review_state is '${review}', not 'approved'; T08 requires APPROVED + MERGEABLE + mergedAt`,
      prUrl,
    };
  }

  // The trigger fired. Recover the actual merge commit SHA via a
  // focused `gh pr view --json mergeCommit,mergedAt` call (the value
  // `readPrReviewState` returns on "approved" is the enum; the audit
  // anchor needs the literal SHA the integration branch now carries).
  const ghCmd =
    `gh pr view --repo ${options.root} ` +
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
    transitionId: "T08",
    decision: "approve_refinement",
    specVersion: options.specVersion,
    acceptanceCriteriaVersion: options.acceptanceCriteriaVersion,
    mergeCommitSha,
    operationId: options.operationId,
    prUrl,
    specBranch: options.specBranch,
  });

  // Side effects — each soft-fail. Run sequentially so the cassette
  // (and the live `gh` / `git` invocations) observe the same order the
  // human would: comment, then delete.
  const warnings: string[] = [];
  const commentPosted = await postIssueComment(options, body);
  if (!commentPosted) {
    warnings.push(
      `issue comment post failed (T08 audit anchor on ${prUrl}); transition still applies`,
    );
  }
  const branchDeleted = await deleteSpecBranch(options);
  if (!branchDeleted) {
    warnings.push(
      `branch delete failed for ${options.specBranch}; transition still applies`,
    );
  }

  return {
    kind: "applied",
    envelope: buildHumanGateEnvelope({
      ticketId: options.ticketPath,
      operationId: options.operationId,
      specVersion: options.specVersion,
      acceptanceCriteriaVersion: options.acceptanceCriteriaVersion,
      mergeCommitSha,
      prUrl,
      specBranch: options.specBranch,
    }),
    mergeCommitSha,
    prUrl,
    warnings,
  };
}

function buildHumanGateEnvelope(args: {
  ticketId: string;
  operationId: string;
  specVersion: string;
  acceptanceCriteriaVersion: string;
  mergeCommitSha: string;
  prUrl: string;
  specBranch: string;
}): HumanGateEnvelope {
  const approvalId = `approval-t08-${args.mergeCommitSha}`;
  const reason =
    `spec approved at PR merge (T08: spec-awaiting-human -> ready-to-implement). ` +
    `merge_commit_sha=${args.mergeCommitSha}; ` +
    `pr_url=${args.prUrl}; ` +
    `spec_branch=${args.specBranch}`;
  const approval: HumanGateEnvelope["refine_approval"] = {
    decision: "approve_refinement",
    spec_version: args.specVersion,
    acceptance_criteria_version: args.acceptanceCriteriaVersion,
    rationale:
      `PR-A merged at ${args.mergeCommitSha}; spec approved (T08). ` +
      `pr_url=${args.prUrl}`,
  };
  const base = {
    operation_id: args.operationId,
    ticket_id: args.ticketId,
    agent: "dsf-gh-t08",
    status: "succeeded" as const,
    proposed_state: "ready-to-implement",
    current_state_observed: "spec-awaiting-human",
    reason,
    output_artifacts: [makeApprovalArtifact(approvalId)] as readonly ReturnType<typeof makeApprovalArtifact>[],
    evidence_refs: [{ artifact_id: approvalId }],
    warnings: [] as readonly string[],
    errors: [] as readonly string[],
    created_at: new Date().toISOString(),
  };
  // The seam returns a structural match for the schema's
  // `HumanGateEnvelope` shape; the dispatch entry validates via the
  // canonical Zod schema before consumption. The cast is local so
  // downstream code sees the typed envelope.
  return {
    ...base,
    kind: "human_gate",
    refine_approval: approval,
  } as unknown as HumanGateEnvelope;
}

// Type guard for `readPrReviewState`'s typed refusal — kept local so the
// file does not import the symbol from a sibling test-helper module.
function isPrReviewRefusal(
  value: PrReviewState | PrReviewRefusal,
): value is PrReviewRefusal {
  return typeof value === "object" && value !== null && "kind" in value;
}
