// GitHub tracker dispatch seam — T19 trigger detector (ticket 10 of
// dsf-github-tracker). The T19 transition
// (`ready-for-review` -> `awaiting-human-decision`) fires when the
// implementation PR (PR-B) has a review whose body contains the
// `[decision-required]` marker — the GH-side signal the reviewer
// raised a scope, risk, security, compliance, or design decision the
// implementer cannot resolve unilaterally.
//
// This seam reads a NEW surface that `readPrReviewState` from ticket
// 01 doesn't expose: the review `body` (the typed enum returns the
// review `state`, not the prose). The seam runs
// `gh pr view --json reviews <n>` to fetch the latest non-dismissed
// review body, parses it for the marker, and routes T19 when the
// marker is present.
//
// PR review rationale is LINKED, NOT COPIED. The reviewer writes their
// rationale on the PR (where it has line context); the Issue comment is
// the audit anchor only — T-number, decision, marker signal,
// commit SHA, PR review URL, and operation_id. Reviewer prose never
// crosses into the ticket or the audit log via this path; the
// envelope's `refine_approval.rationale` is the PR review URL.
//
// The implementation branch is NOT deleted on this path — a human will
// revisit (either implement the decision or close the PR). Mirrors the
// T10 close-without-merge policy: DSF never issues
// `git push origin --delete` from this path.
//
// Pure types + Zod only — no runtime dependency on LangGraph or Vercel AI
// SDK. The `shellOut` dependency mirrors `intake-fetch.ts` so the cassette
// pattern from `tests/repository-gh.test.ts` and `tests/dispatch-t08.test.ts`
// applies unchanged.
import { z } from "zod";

import type { HumanGateEnvelope } from "../envelope_impl/schemas.ts";

// Minimal `shellOut` shape the seam needs from the host. Mirrors
// `intake-fetch.ts: FetchDependencies.shellOut` and the GitHub-tracker's
// prior dispatch seams.
export interface GhT19ShellOut {
  shellOut: (cmd: string) => Promise<{ stdout: string }>;
}

// The decision signal the seam derives from the latest non-dismissed
// PR-B review body.
//
//   - `requires_human_decision` — the body carries the
//     `[decision-required]` marker; T19 fires.
//   - `none` — the body does not carry the marker; the dispatch entry
//     skips the tick (T17 / T18 / pending paths own those).
export type ReviewDecisionSignal = "requires_human_decision" | "none";

// Inputs the dispatch entry point passes when probing whether a
// GitHub-tracked ticket at `ready-for-review` should fire T19.
export interface ProposeT19Options extends GhT19ShellOut {
  readonly issueNumber: number;
  // `owner/repo` form, same shape the GitHub-tracker seams use.
  readonly repo: string;
  // The local ticket path the dispatch entry is driving on.
  readonly ticketPath: string;
  // The literal implement commit SHA (the PR-B head SHA).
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
// `dispatch-t17.ts` / `dispatch-t18.ts` shape:
//
//   - `applied`        — T19 envelope built; comment posted (soft-fail).
//                        The implementation branch is preserved (no
//                        delete).
//   - `no_transition`  — latest non-dismissed PR-B review body has no
//                        `[decision-required]` marker.
//   - `refused`        — typed refusal (parse failure, etc.). The
//                        dispatch entry logs and skips the tick.
export type T19TriggerResult =
  | {
      readonly kind: "applied";
      readonly envelope: HumanGateEnvelope;
      // The PR URL (audit anchor on the envelope's reason).
      readonly prUrl: string;
      // Soft-fail warnings. Non-empty if the side effect failed; the
      // envelope is still fully populated and the transition still applies.
      readonly warnings: readonly string[];
    }
  | {
      readonly kind: "no_transition";
      readonly signal: ReviewDecisionSignal;
      readonly prUrl?: string;
    }
  | {
      readonly kind: "refused";
      readonly reason: string;
    };

// Local Zod schema for the `gh pr view --json reviews <n>` payload the
// seam reads to recover the latest non-dismissed review body. Kept
// narrow on purpose: this seam only cares about the review `state` and
// `body` (the marker detection), not the rest of the review view.
const ReviewEntrySchema = z.object({
  state: z.string(),
  submittedAt: z.string().optional(),
  body: z.string().optional(),
});
const GhPrReviewsViewSchema = z.object({
  reviews: z.array(ReviewEntrySchema),
});

// Case-insensitive marker match: the literal tag `[decision-required]`,
// in any case combination (reviewers may type `[DECISION-REQUIRED]` or
// `[Decision-Required]`).
const DECISION_REQUIRED_MARKER = /\[decision-required\]/i;

// The marker signal the latest non-dismissed review body carries.
// Mirrors the filter shape `readPrReviewState` uses (tickets 01 / 02 / 04):
// dismissed reviews are ignored, and the latest non-dismissed review
// (by `submittedAt`) is the deciding slot.
function deriveSignalFromReviews(
  reviews: readonly z.infer<typeof ReviewEntrySchema>[],
): ReviewDecisionSignal {
  const sorted = [...reviews]
    .filter((r) => r.state !== "DISMISSED")
    .sort((a, b) => {
      const ta = a.submittedAt ?? "";
      const tb = b.submittedAt ?? "";
      return ta < tb ? 1 : ta > tb ? -1 : 0;
    });
  const latest = sorted[0];
  if (latest === undefined) return "none";
  if (typeof latest.body !== "string") return "none";
  return DECISION_REQUIRED_MARKER.test(latest.body)
    ? "requires_human_decision"
    : "none";
}

function prUrlFor(repo: string, issueNumber: number): string {
  return `https://github.com/${repo}/pull/${issueNumber}`;
}

// Posix-style single-quote escape for embedding the body in a single
// shell argument on the `gh issue comment --body '...'` command.
function shellQuoteBody(body: string): string {
  return `'${body.replace(/'/g, `'\\''`)}'`;
}

// The Issue comment body the seam posts. Carries the audit anchor:
// T-number, decision, marker signal, commit SHA, spec/AC versions,
// PR URL, PR review URL, and operation_id.
function buildCommentBody(args: {
  readonly transitionId: string;
  readonly decision: string;
  readonly markerSignal: string;
  readonly commitSha: string;
  readonly specVersion: string;
  readonly acceptanceCriteriaVersion: string;
  readonly operationId: string;
  readonly prUrl: string;
  readonly prReviewUrl: string;
}): string {
  return [
    `[${args.transitionId}] ${args.decision}`,
    `marker_signal: ${args.markerSignal}`,
    `commit_sha: ${args.commitSha}`,
    `spec_version: ${args.specVersion}`,
    `acceptance_criteria_version: ${args.acceptanceCriteriaVersion}`,
    `pr_url: ${args.prUrl}`,
    `pr_review_url: ${args.prReviewUrl}`,
    `operation_id: ${args.operationId}`,
  ].join("\n");
}

function makeApprovalArtifact(approvalId: string, createdAt: string) {
  return {
    artifact_id: approvalId,
    type: "approval" as const,
    uri: `inline://github-tracker-t19/${approvalId}`,
    content_sha256: createdAt,
    created_at: createdAt,
  };
}

// Async side-effect helper, isolated for soft-fail. Returns `true` on
// success, `false` on swallowed failure.
async function postIssueComment(
  options: ProposeT19Options,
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
 * The T19 trigger detector and envelope builder. Reads PR-B review
 * bodies via `gh pr view --json reviews <n>` (the new surface
 * `readPrReviewState` doesn't expose), finds the latest non-dismissed
 * review body, and routes T19 when it carries the
 * `[decision-required]` marker.
 *
 * Returns `{ kind: "applied", envelope, prUrl, warnings }` when the
 * trigger fires. The envelope is the typed `human_gate` envelope the
 * dispatch entry feeds into `decide`:
 *   - `proposed_state: "awaiting-human-decision"` (T19)
 *   - `current_state_observed: "ready-for-review"`
 *   - `refine_approval.decision: "free_form_decision"`
 *   - `refine_approval.spec_version` / `acceptance_criteria_version`
 *   - `refine_approval.rationale: <PR review URL>` (linked, never copied)
 *   - `output_artifacts[0].type: "approval"` (step 8 of `decide`
 *     requires an approval artifact for human-gate transitions).
 *
 * Side effects are SOFT: a failure on `gh issue comment` is recorded
 * as a `warnings[]` entry but the envelope is still fully populated
 * and the dispatch entry still applies the transition. The
 * implementation branch is NOT deleted on this path — a human will
 * revisit.
 */
export async function dispatchT19FromReviewDecisionRequiredMarker(
  options: ProposeT19Options,
): Promise<T19TriggerResult> {
  const prUrl = prUrlFor(options.repo, options.issueNumber);

  // Read the reviews array. This is a NEW surface (readPrReviewState
  // returns the typed review enum, not the prose).
  const ghCmd =
    `gh pr view --repo ${options.repo} ` +
    `--json reviews ${options.issueNumber}`;
  const { stdout } = await options.shellOut(ghCmd);
  let parsed;
  try {
    parsed = GhPrReviewsViewSchema.parse(JSON.parse(stdout));
  } catch (err) {
    return {
      kind: "refused",
      reason: `gh pr view returned unexpected shape on T19 read: ${(err as Error).message}`,
    };
  }

  const signal = deriveSignalFromReviews(parsed.reviews);
  if (signal === "none") {
    return {
      kind: "no_transition",
      signal,
      prUrl,
    };
  }

  // The trigger fired. Build the body, then run the soft-fail side
  // effect (comment only — no branch delete).
  const body = buildCommentBody({
    transitionId: "T19",
    decision: "free_form_decision",
    markerSignal: "[decision-required]",
    commitSha: options.commitSha,
    specVersion: options.specVersion,
    acceptanceCriteriaVersion: options.acceptanceCriteriaVersion,
    operationId: options.operationId,
    prUrl,
    prReviewUrl: options.prReviewUrl,
  });

  const warnings: string[] = [];
  const commentPosted = await postIssueComment(options, body);
  if (!commentPosted) {
    warnings.push(
      `issue comment post failed (T19 audit anchor on ${prUrl}); transition still applies`,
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
}): HumanGateEnvelope {
  const ts = new Date().toISOString();
  const approvalId = `approval-t19-${args.commitSha}`;
  const reason =
    `PR-B review raised [decision-required] marker (T19: ready-for-review -> awaiting-human-decision). ` +
    `commit_sha=${args.commitSha}; ` +
    `pr_url=${args.prUrl}; ` +
    `pr_review_url=${args.prReviewUrl}`;
  const approval: HumanGateEnvelope["refine_approval"] = {
    decision: "free_form_decision",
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
    agent: "dsf-gh-t19",
    status: "succeeded" as const,
    proposed_state: "awaiting-human-decision",
    current_state_observed: "ready-for-review",
    reason,
    output_artifacts: [makeApprovalArtifact(approvalId, ts)] as readonly ReturnType<typeof makeApprovalArtifact>[],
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