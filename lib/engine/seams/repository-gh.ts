// GitHub repository seam (ticket 01 — dsf-github-tracker). The typed
// surface that reads PR review state from the `gh` CLI. Today the seam
// exposes one read (`readPrReviewState`); follow-up tickets (02/03/04)
// wire the returned enum to the T08/T09/T10 transitions, and ticket 05
// uses the same seam family to open the spec PR.
//
// Why a seam: the dispatch entry point invokes this once a ticket's
// tracker kind is `github` AND its `current_state_observed` is
// `spec-awaiting-human`. Keeping the `gh` call behind an injected
// `shellOut` lets tests replay cassettes instead of invoking the live
// CLI — the same pattern `intake-fetch.ts` uses for `gh issue view`.
//
// Pure types + Zod only — no runtime dependency on LangGraph or Vercel AI
// SDK.
import { z } from "zod";

/** The four typed review states the dispatch consumes. */
export type PrReviewState =
  | "approved"
  | "changes_requested"
  | "closed_without_merge"
  | "pending";

/** Why the seam could not return a `PrReviewState`. */
export interface PrReviewRefusal {
  readonly kind: "parse_failure";
  readonly issueNumber: number;
  readonly reason: string;
}

/** Allowed values for `reviews[].state` per `gh pr view --json reviews`. */
const REVIEW_STATE_VALUES = [
  "APPROVED",
  "CHANGES_REQUESTED",
  "COMMENTED",
  "DISMISSED",
  "PENDING",
  "REQUESTED",
] as const;

/** Allowed values for `mergeable` per `gh pr view --json mergeable`. */
const MERGEABLE_VALUES = ["MERGEABLE", "CONFLICTING", "UNKNOWN"] as const;

/** Allowed values for `state` per `gh pr view --json state`. */
const PR_STATE_VALUES = ["OPEN", "CLOSED", "MERGED"] as const;

/** Allowed values for `mergeStateStatus`. Empty string is valid (`""`). */
const MERGE_STATE_STATUS_VALUES = [
  "CLEAN",
  "DIRTY",
  "BLOCKED",
  "UNSTABLE",
  "DRAFT",
  "",
] as const;

const ReviewSchema = z.object({
  state: z.enum(REVIEW_STATE_VALUES),
  submittedAt: z.string().optional(),
});

const GhPrReviewViewSchema = z.object({
  mergeable: z.enum(MERGEABLE_VALUES),
  mergeStateStatus: z.enum(MERGE_STATE_STATUS_VALUES),
  state: z.enum(PR_STATE_VALUES),
  mergedAt: z.string().nullable(),
  reviews: z.array(ReviewSchema),
});

/** The parsed shape of `gh pr view --json mergeable,...,mergedAt <n>`. */
export type GhPrReviewView = z.infer<typeof GhPrReviewViewSchema>;

/** What the seam needs from the host. Mirrors `FetchDependencies.shellOut`. */
export interface GhShellOut {
  shellOut: (cmd: string) => Promise<{ stdout: string }>;
}

export interface ReadPrReviewStateOptions extends GhShellOut {}

/**
 * Runs `gh pr view --json mergeable,mergeStateStatus,reviews,state,mergedAt <n>`
 * via the injected `shellOut` and parses the JSON response into one of:
 *
 * - `'approved'` — the latest non-dismissed review is `APPROVED`,
 *   `mergeable` is `MERGEABLE`, and `mergedAt` is non-null (the PR has
 *   actually landed).
 * - `'changes_requested'` — the latest non-dismissed review is
 *   `CHANGES_REQUESTED`.
 * - `'closed_without_merge'` — `state` is `CLOSED` and `mergedAt` is
 *   `null`.
 * - `'pending'` — none of the above (the PR is still open with no
 *   decisive review, or only `COMMENTED`/`PENDING` reviews so far).
 *
 * An unexpected `gh` response (bad JSON, missing fields, unknown enum
 * value) is returned as a typed `PrReviewRefusal`, not thrown — the
 * dispatch entry point can log and skip rather than crash.
 */
export async function readPrReviewState(
  issueNumber: number,
  root: string,
  options: ReadPrReviewStateOptions,
): Promise<PrReviewState | PrReviewRefusal> {
  const cmd =
    `gh pr view --repo ${root} ` +
    `--json mergeable,mergeStateStatus,reviews,state,mergedAt ${issueNumber}`;
  const { stdout } = await options.shellOut(cmd);

  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    return {
      kind: "parse_failure",
      issueNumber,
      reason: `gh pr view returned invalid JSON: ${(err as Error).message}`,
    };
  }

  const result = GhPrReviewViewSchema.safeParse(parsed);
  if (!result.success) {
    return {
      kind: "parse_failure",
      issueNumber,
      reason: `gh pr view returned unexpected shape: ${result.error.message}`,
    };
  }

  const view = result.data;

  if (view.state === "CLOSED" && view.mergedAt === null) {
    return "closed_without_merge";
  }

  // Find the latest non-dismissed review. `gh` orders reviews by
  // submission time, but we still sort to be defensive against clock
  // skew or backfilled entries.
  const decisive = view.reviews
    .filter((r) => r.state !== "DISMISSED")
    .filter((r) => r.state !== "PENDING" && r.state !== "REQUESTED")
    .sort((a, b) => {
      const ta = a.submittedAt ?? "";
      const tb = b.submittedAt ?? "";
      return ta < tb ? 1 : ta > tb ? -1 : 0;
    });

  const latest = decisive[0];
  if (latest?.state === "APPROVED") {
    if (view.mergeable === "MERGEABLE" && view.mergedAt !== null) {
      return "approved";
    }
    // An APPROVED review on an unmerged PR with mergeable != MERGEABLE
    // is still pending — keep the dispatch from advancing to a
    // not-yet-mergeable state.
    return "pending";
  }
  if (latest?.state === "CHANGES_REQUESTED") {
    return "changes_requested";
  }

  return "pending";
}