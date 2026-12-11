// GitHub tracker dispatch seam — T17 trigger detector (ticket 08 of
// l3sf-github-tracker). The T17 transition
// (`ready-for-review` -> `ready-to-implement`) fires when the
// implementation PR (PR-B) has a `CHANGES_REQUESTED` review. This seam
// consumes ticket 01's `readPrReviewState` to detect the trigger condition,
// builds the typed `human_gate` envelope the dispatch entry feeds into
// `decide`, posts the audit Issue comment via `gh issue comment`, and
// auto-deletes the implementation branch via
// `git push origin --delete ticket/<NN>-<slug>` (soft-fail — neither
// side-effect failure may abort the transition).
//
// Why a separate seam from `dispatch-t08.ts`: T08 reads PR-A review
// state and routes on APPROVED + merged (spec-side approval). T17 reads
// PR-B review state and routes on CHANGES_REQUESTED (implement-side
// rejection). Same shellOut / envelope shape / soft-fail policy; the
// branches and decision labels differ. The T18 arm (PR-B APPROVED +
// merged -> ready-for-verify) is owned by a follow-up ticket; this seam
// returns `no_transition` on `approved` so the T18 arm can take it.
//
// PR review rationale is LINKED, NOT COPIED. The reviewer writes their
// rationale on the PR (where it has line context); the Issue comment is
// the audit anchor only — T-number, decision, exact spec/AC versions,
// commit SHA, PR review URL, and operation_id. Reviewer prose never
// crosses into the ticket or the audit log via this path.
//
// Pure types + Zod only — no runtime dependency on LangGraph or Vercel AI
// SDK. The `shellOut` dependency mirrors `intake-fetch.ts` so the cassette
// pattern from `tests/repository-gh.test.ts` and `tests/dispatch-t08.test.ts`
// applies unchanged.
import { randomUUID } from "node:crypto";

import {
  readPrReviewState,
  type PrReviewRefusal,
  type PrReviewState,
} from "./repository-gh.ts";
import type { HumanGateEnvelope } from "../envelope_impl/schemas.ts";
import type { OutputArtifact } from "../envelope_impl/schemas.ts";
import { postGhIssueComment } from "./github-tracker-comment.ts";

// Minimal `shellOut` shape the seam needs from the host. Mirrors
// `intake-fetch.ts: FetchDependencies.shellOut` and the GitHub-tracker's
// prior dispatch seams (tickets 02/03/04/07).
export interface GhT17ShellOut {
  shellOut: (cmd: string) => Promise<{ stdout: string }>;
}

// Inputs the dispatch entry point passes when probing whether a
// GitHub-tracked ticket at `ready-for-review` should now fire T17.
export interface ProposeT17Options extends GhT17ShellOut {
  readonly issueNumber: number;
  // `owner/repo` form, same shape the GitHub-tracker seams use.
  readonly repo: string;
  // The local ticket path the dispatch entry is driving on.
  readonly ticketPath: string;
  // The implementation branch the T11 seam cut on PR-B open. Auto-
  // deleted after T17 lands — the implementer re-branches on a fresh
  // `ticket/<NN>-<slug>` from the integration branch tip on the next
  // T11.
  readonly implementationBranch: string;
  // The literal implement commit SHA (the PR-B head SHA) — recorded
  // on the audit comment for traceability.
  readonly commitSha: string;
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
//   - `applied`        — T17 envelope built; comment posted + branch
//                        deleted (each soft-fail recorded as a warning).
//   - `no_transition`  — PR-B not in the CHANGES_REQUESTED state yet.
//                        The dispatch entry skips the tick. The T18
//                        arm (ticket follow-up) owns the approved +
//                        merged case.
//   - `refused`        — typed refusal (parse failure, etc.). The
//                        dispatch entry logs and skips the tick.
export type T17TriggerResult =
  | {
      readonly kind: "applied";
      readonly envelope: HumanGateEnvelope;
      // The PR URL (audit anchor on the envelope's rationale).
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
// (Migration note: ticket 11 migrated the inline `shellQuoteBody`
// helper + the `postIssueComment` wrapper to the shared
// `postGhIssueComment` seam in `github-tracker-comment.ts`. The
// `deleteImplementationBranch` wrapper below stays inline because the
// shared seam is `gh issue comment`-only.)

// The Issue comment body the seam posts. Carries the audit anchor:
// T-number, decision, spec/AC versions, commit SHA, PR review URL, and
// operation_id. Kept as plain text so humans can grep it.
function buildCommentBody(args: {
  readonly transitionId: string;
  readonly decision: string;
  readonly specVersion: string;
  readonly acceptanceCriteriaVersion: string;
  readonly commitSha: string;
  readonly operationId: string;
  readonly prUrl: string;
  readonly prReviewUrl: string;
  readonly implementationBranch: string;
}): string {
  return [
    `[${args.transitionId}] ${args.decision}`,
    `spec_version: ${args.specVersion}`,
    `acceptance_criteria_version: ${args.acceptanceCriteriaVersion}`,
    `commit_sha: ${args.commitSha}`,
    `pr_url: ${args.prUrl}`,
    `pr_review_url: ${args.prReviewUrl}`,
    `implementation_branch: ${args.implementationBranch}`,
    `operation_id: ${args.operationId}`,
  ].join("\n");
}

function makeApprovalArtifact(approvalId: string, createdAt: string): OutputArtifact {
  return {
    artifact_id: approvalId,
    type: "approval" as const,
    uri: `inline://github-tracker-t17/${approvalId}`,
    content_sha256: createdAt, // placeholder hash; the actual approval payload is the envelope itself
    created_at: createdAt,
  };
}

// Async side-effect helpers, each isolated for soft-fail. Returns `true`
// on success, `false` on swallowed failure. The caller builds the
// warning text from the returned boolean. The `postIssueComment`
// wrapper was migrated to the shared `postGhIssueComment` seam in
// `github-tracker-comment.ts` (ticket 11); the branch-delete wrapper
// below stays inline because the shared seam is `gh issue comment`-only.

async function deleteImplementationBranch(
  options: ProposeT17Options,
): Promise<boolean> {
  const cmd = `git push origin --delete ${options.implementationBranch}`;
  try {
    await options.shellOut(cmd);
    return true;
  } catch {
    return false;
  }
}

/**
 * The T17 trigger detector and envelope builder. Reads PR-B review state
 * via the injected `shellOut` (reusing ticket 01's `readPrReviewState`),
 * and when the trigger fires (latest non-dismissed review is
 * `CHANGES_REQUESTED`), posts the audit Issue comment + auto-deletes the
 * implementation branch.
 *
 * Trigger condition: `pr_review_state === "changes_requested"`.
 *
 * Returns `{ kind: "applied", envelope, prUrl, warnings }` when the
 * trigger fires. The envelope is the typed `human_gate` envelope the
 * dispatch entry feeds into `decide`:
 *   - `proposed_state: "ready-to-implement"` (T17)
 *   - `current_state_observed: "ready-for-review"`
 *   - `refine_approval.decision: "request_changes"`
 *   - `refine_approval.spec_version` / `acceptance_criteria_version`
 *   - `refine_approval.rationale: <PR review URL>` (linked, never copied)
 *   - `output_artifacts[0].type: "approval"` (step 8 of `decide`
 *     requires an approval artifact for human-gate transitions).
 *
 * Side effects are SOFT: a failure on either `gh issue comment` or
 * `git push origin --delete` is recorded as a `warnings[]` entry but
 * the envelope is still fully populated and the dispatch entry still
 * applies the transition.
 */
export async function dispatchT17FromPrChangesRequested(
  options: ProposeT17Options,
): Promise<T17TriggerResult> {
  const prUrl = prUrlFor(options.repo, options.issueNumber);

  // Ticket 01's read path: returns the typed review enum (or a typed
  // refusal on parse failure). The trigger condition for T17 is
  // "changes_requested"; any other value returns no_transition so the
  // dispatch entry skips the tick.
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
  if (review !== "changes_requested") {
    return {
      kind: "no_transition",
      reason: review,
      prUrl,
    };
  }

  // The trigger fired. Build the body, then run the soft-fail side
  // effects (comment + branch delete) before returning the envelope.
  const body = buildCommentBody({
    transitionId: "T17",
    decision: "request_changes",
    specVersion: options.specVersion,
    acceptanceCriteriaVersion: options.acceptanceCriteriaVersion,
    commitSha: options.commitSha,
    operationId: options.operationId,
    prUrl,
    prReviewUrl: options.prReviewUrl,
    implementationBranch: options.implementationBranch,
  });

  const warnings: string[] = [];
  const commentResult = await postGhIssueComment({
    issueNumber: options.issueNumber,
    repo: options.repo,
    body,
    shellOut: options.shellOut,
  });
  if (!commentResult.ok) {
    warnings.push(
      `issue comment post failed (T17 audit anchor on ${prUrl}); transition still applies`,
    );
  }
  const branchDeleted = await deleteImplementationBranch(options);
  if (!branchDeleted) {
    warnings.push(
      `branch delete failed for ${options.implementationBranch}; transition still applies`,
    );
  }

  return {
    kind: "applied",
    envelope: buildHumanGateEnvelope({
      ticketPath: options.ticketPath,
      operationId: options.operationId,
      specVersion: options.specVersion,
      acceptanceCriteriaVersion: options.acceptanceCriteriaVersion,
      commitSha: options.commitSha,
      prUrl,
      prReviewUrl: options.prReviewUrl,
      implementationBranch: options.implementationBranch,
    }),
    prUrl,
    warnings,
  };
}

function buildHumanGateEnvelope(args: {
  ticketPath: string;
  operationId: string;
  specVersion: string;
  acceptanceCriteriaVersion: string;
  commitSha: string;
  prUrl: string;
  prReviewUrl: string;
  implementationBranch: string;
}): HumanGateEnvelope {
  const ts = new Date().toISOString();
  const approvalId = `approval-t17-${args.commitSha}`;
  const reason =
    `PR-B review requested changes (T17: ready-for-review -> ready-to-implement). ` +
    `commit_sha=${args.commitSha}; ` +
    `pr_url=${args.prUrl}; ` +
    `implementation_branch=${args.implementationBranch}`;
  const approval: HumanGateEnvelope["refine_approval"] = {
    decision: "request_changes",
    spec_version: args.specVersion,
    acceptance_criteria_version: args.acceptanceCriteriaVersion,
    // PR review rationale is LINKED, NOT COPIED. The reviewer writes
    // their prose on the PR where it has line context; the envelope's
    // `rationale` is the PR review URL so the audit event always carries
    // the link back without reproducing reviewer text.
    rationale: args.prReviewUrl,
  };
  const base = {
    operation_id: args.operationId,
    ticket_id: args.ticketPath,
    agent: "l3sf-gh-t17",
    status: "succeeded" as const,
    proposed_state: "ready-to-implement",
    current_state_observed: "ready-for-review",
    reason,
    output_artifacts: [makeApprovalArtifact(approvalId, ts)] as readonly OutputArtifact[],
    evidence_refs: [{ artifact_id: approvalId }],
    warnings: [] as readonly string[],
    errors: [] as readonly string[],
    created_at: ts,
  };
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