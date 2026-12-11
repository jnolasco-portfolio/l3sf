// Ticket 09 seam tests (l3sf-github-tracker) — the GitHub-path T18 dispatch.
//
//   - dispatchT18FromPrReviewApprovedMerged(options): the typed T18
//     trigger detector and envelope builder. Reads PR-B review state
//     via the same injected `shellOut` (ticket 01's `readPrReviewState`),
//     confirms the T18 trigger (latest review APPROVED + mergeable
//     MERGEABLE + mergedAt !== null — the same condition
//     `readPrReviewState` reports as "approved"), builds the typed
//     `review` envelope the dispatch entry feeds into `decide`
//     (result: approved; reviewed_commit_sha: <merge SHA>;
//     findings: empty), and posts the T18 Issue comment via
//     `gh issue comment <n> --body <comment>`. No branch deletion —
//     PR-B is already merged.
//
// Side effects on the T18 path:
//   - Issue comment post failure is SOFT (logged, transition still
//     applies).
//
// Mirrors `dispatch-t08.ts` (the spec-side counterpart) but routes the
// implement path: proposed_state=ready-for-verify (not
// ready-to-implement), envelope kind=review (not human_gate), no
// branch-delete step.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  dispatchT18FromPrReviewApprovedMerged,
} from "../../../lib/engine/seams/dispatch-t18.ts";
import type { GhPrReviewView } from "../../../lib/engine/seams/repository-gh.ts";

const ISSUE_NUMBER = 42;
const REPO = "acme/widgets";
const TICKET_PATH =
  ".scratch/l3sf-github-tracker/issues/06-gh-tracker-t11-implement-pr.md";
const PR_REVIEW_URL = "https://github.com/acme/widgets/pull/99#pullrequestreview-7";
const MERGE_COMMIT_SHA = "abc1234567890abcdef1234567890abcdef1234";
const SPEC_VERSION = "1.0.0";
const AC_VERSION = "1.1.0";
const OPERATION_ID = "op-t18-001";

function makeShellOut(stdoutFor: (cmd: string) => string) {
  const recorded: string[] = [];
  const fn = async (cmd: string) => {
    recorded.push(cmd);
    return { stdout: stdoutFor(cmd) };
  };
  return { fn, recorded };
}

/** Recording shellOut whose `gh pr view` (review state) and `gh pr view --json
 *  mergeCommit,mergedAt` (merge SHA recovery) replies both come from the
 *  supplied fixtures. Every other command returns empty stdout. */
function recordingShellOutForApprovedMerged(opts: {
  reviewView: GhPrReviewView;
  mergeCommitSha?: string;
  mergedAt?: string;
}) {
  return makeShellOut((cmd) => {
    if (/--json mergeCommit,mergedAt/.test(cmd)) {
      return JSON.stringify({
        mergeCommit: { oid: opts.mergeCommitSha ?? MERGE_COMMIT_SHA },
        mergedAt: opts.mergedAt ?? "2026-09-27T10:00:00Z",
      });
    }
    if (/^gh pr view /.test(cmd)) {
      return JSON.stringify(opts.reviewView);
    }
    return "";
  });
}

const APPROVED_MERGED_VIEW: GhPrReviewView = {
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  state: "MERGED",
  mergedAt: "2026-09-27T10:00:00Z",
  reviews: [
    { state: "APPROVED", submittedAt: "2026-09-27T10:00:00Z" },
  ],
};

const CHANGES_REQUESTED_VIEW: GhPrReviewView = {
  mergeable: "MERGEABLE",
  mergeStateStatus: "DIRTY",
  state: "OPEN",
  mergedAt: null,
  reviews: [
    { state: "CHANGES_REQUESTED", submittedAt: "2026-09-27T10:00:00Z" },
  ],
};

const PENDING_VIEW: GhPrReviewView = {
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  state: "OPEN",
  mergedAt: null,
  reviews: [],
};

const CLOSED_WITHOUT_MERGE_VIEW: GhPrReviewView = {
  mergeable: "UNKNOWN",
  mergeStateStatus: "",
  state: "CLOSED",
  mergedAt: null,
  reviews: [],
};

function baseOptions(opts?: {
  reviewView?: GhPrReviewView;
  shellOut?: (cmd: string) => Promise<{ stdout: string }>;
  operationId?: string;
  prReviewUrl?: string;
}) {
  const reviewView = opts?.reviewView ?? APPROVED_MERGED_VIEW;
  const cassetteFn = (cmd: string) => {
    if (/--json mergeCommit,mergedAt/.test(cmd)) {
      return JSON.stringify({
        mergeCommit: { oid: MERGE_COMMIT_SHA },
        mergedAt: "2026-09-27T10:00:00Z",
      });
    }
    if (/^gh pr view /.test(cmd)) {
      return JSON.stringify(reviewView);
    }
    return "";
  };
  return {
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    ticketPath: TICKET_PATH,
    specVersion: SPEC_VERSION,
    acceptanceCriteriaVersion: AC_VERSION,
    operationId: opts?.operationId ?? OPERATION_ID,
    prReviewUrl: opts?.prReviewUrl ?? PR_REVIEW_URL,
    shellOut: opts?.shellOut ?? (async (cmd: string) => ({ stdout: cassetteFn(cmd) })),
  };
}

test("dispatch-t18: APPROVED + MERGEABLE + mergedAt fires T18 with `applied` kind", async () => {
  const { fn } = recordingShellOutForApprovedMerged({
    reviewView: APPROVED_MERGED_VIEW,
  });
  const result = await dispatchT18FromPrReviewApprovedMerged(
    baseOptions({ shellOut: fn }),
  );
  assert.equal(result.kind, "applied");
});

test("dispatch-t18: T18 envelope is a typed review envelope with result=approved and the literal merge commit SHA", async () => {
  const { fn } = recordingShellOutForApprovedMerged({
    reviewView: APPROVED_MERGED_VIEW,
  });
  const result = await dispatchT18FromPrReviewApprovedMerged(
    baseOptions({ shellOut: fn }),
  );
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  assert.equal(result.envelope.kind, "review");
  assert.equal(result.envelope.review_analysis.result, "approved");
  assert.equal(result.envelope.review_analysis.reviewed_commit_sha, MERGE_COMMIT_SHA);
  // The GH-side review produced no L3SF ReviewFindings — those live on
  // the PR review (where they have line context), not in the audit log.
  assert.deepEqual(result.envelope.review_analysis.findings, []);
});

test("dispatch-t18: T18 envelope routes to ready-for-verify (T18) with current_state_observed ready-for-review", async () => {
  const { fn } = recordingShellOutForApprovedMerged({
    reviewView: APPROVED_MERGED_VIEW,
  });
  const result = await dispatchT18FromPrReviewApprovedMerged(
    baseOptions({ shellOut: fn }),
  );
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  assert.equal(result.envelope.proposed_state, "ready-for-verify");
  assert.equal(result.envelope.current_state_observed, "ready-for-review");
});

test("dispatch-t18: T18 Issue comment records T-number, decision, commit_sha, versions, PR URL, PR review URL, operation_id", async () => {
  const { fn, recorded } = recordingShellOutForApprovedMerged({
    reviewView: APPROVED_MERGED_VIEW,
  });
  await dispatchT18FromPrReviewApprovedMerged(baseOptions({ shellOut: fn }));

  const commentCmds = recorded.filter((cmd) => /^gh issue comment /.test(cmd));
  assert.equal(commentCmds.length, 1);
  const body = commentCmds[0] ?? "";

  assert.match(body, /\bT18\b/, `must contain T18: ${body}`);
  assert.match(body, /\bapprove\b/, `must contain approve decision: ${body}`);
  assert.match(body, new RegExp(`\\b${MERGE_COMMIT_SHA}\\b`), `must contain commit_sha: ${body}`);
  assert.match(body, new RegExp(`\\b${SPEC_VERSION}\\b`), `must contain spec_version: ${body}`);
  assert.match(body, new RegExp(`\\b${AC_VERSION}\\b`), `must contain acceptance_criteria_version: ${body}`);
  assert.match(
    body,
    new RegExp(`https:\\/\\/github\\.com\\/${REPO.replace(/\//g, "\\/")}\\/pull\\/${ISSUE_NUMBER}`),
    `must contain PR URL: ${body}`,
  );
  assert.match(
    body,
    new RegExp(PR_REVIEW_URL.replace(/\//g, "\\/")),
    `must contain PR review URL: ${body}`,
  );
  assert.match(body, new RegExp(`\\b${OPERATION_ID}\\b`), `must contain operation_id: ${body}`);
});

test("dispatch-t18: T18 does NOT delete any branch (PR-B is already merged)", async () => {
  const { fn, recorded } = recordingShellOutForApprovedMerged({
    reviewView: APPROVED_MERGED_VIEW,
  });
  await dispatchT18FromPrReviewApprovedMerged(baseOptions({ shellOut: fn }));

  const deleteCmds = recorded.filter((cmd) => /^git push origin --delete /.test(cmd));
  assert.equal(deleteCmds.length, 0, `T18 must not delete any branch; got: ${deleteCmds.join(", ")}`);
});

test("dispatch-t18: Issue-comment post failure is SOFT — applied result still returned, warning recorded", async () => {
  const { fn } = recordingShellOutForApprovedMerged({
    reviewView: APPROVED_MERGED_VIEW,
  });
  const wrapped = async (cmd: string) => {
    if (/^gh issue comment /.test(cmd)) {
      throw new Error("gh: not authenticated");
    }
    return fn(cmd);
  };

  const result = await dispatchT18FromPrReviewApprovedMerged(
    baseOptions({ shellOut: wrapped }),
  );
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;
  assert.ok(
    result.warnings.some((w) => /issue comment post failed/i.test(w)),
    `warnings must include issue comment post failure; got ${result.warnings.join(", ")}`,
  );
});

test("dispatch-t18: CHANGES_REQUESTED review returns no_transition (T17 arm owns it)", async () => {
  const { fn } = recordingShellOutForApprovedMerged({
    reviewView: CHANGES_REQUESTED_VIEW,
  });
  const result = await dispatchT18FromPrReviewApprovedMerged(
    baseOptions({ shellOut: fn }),
  );
  assert.equal(result.kind, "no_transition");
  if (result.kind !== "no_transition") return;
  assert.equal(result.reason, "changes_requested");
});

test("dispatch-t18: pending review returns no_transition", async () => {
  const { fn } = recordingShellOutForApprovedMerged({
    reviewView: PENDING_VIEW,
  });
  const result = await dispatchT18FromPrReviewApprovedMerged(
    baseOptions({ shellOut: fn }),
  );
  assert.equal(result.kind, "no_transition");
  if (result.kind !== "no_transition") return;
  assert.equal(result.reason, "pending");
});

test("dispatch-t18: closed PR without merge returns no_transition", async () => {
  const { fn } = recordingShellOutForApprovedMerged({
    reviewView: CLOSED_WITHOUT_MERGE_VIEW,
  });
  const result = await dispatchT18FromPrReviewApprovedMerged(
    baseOptions({ shellOut: fn }),
  );
  assert.equal(result.kind, "no_transition");
  if (result.kind !== "no_transition") return;
  assert.equal(result.reason, "closed_without_merge");
});

test("dispatch-t18: readPrReviewState parse failure returns refused", async () => {
  const { fn } = makeShellOut((cmd) => {
    if (/^gh pr view /.test(cmd)) {
      return "Usage: gh pr view [...]";
    }
    return "";
  });
  const result = await dispatchT18FromPrReviewApprovedMerged(
    baseOptions({ shellOut: fn }),
  );
  assert.equal(result.kind, "refused");
  if (result.kind !== "refused") return;
  assert.match(result.reason, /readPrReviewState|parse/i);
});

test("dispatch-t18: APPROVED review on a CONFLICTING PR returns no_transition (T18 requires MERGEABLE + mergedAt)", async () => {
  // Same APPROVED review but the PR is CONFLICTING and mergedAt is null.
  // The trigger condition requires MERGEABLE + mergedAt !== null, so the
  // review alone is not enough — readPrReviewState reports "pending".
  const view: GhPrReviewView = {
    mergeable: "CONFLICTING",
    mergeStateStatus: "DIRTY",
    state: "OPEN",
    mergedAt: null,
    reviews: [
      { state: "APPROVED", submittedAt: "2026-09-27T10:00:00Z" },
    ],
  };
  const { fn } = recordingShellOutForApprovedMerged({ reviewView: view });
  const result = await dispatchT18FromPrReviewApprovedMerged(
    baseOptions({ shellOut: fn }),
  );
  assert.equal(result.kind, "no_transition");
  if (result.kind !== "no_transition") return;
  assert.equal(result.reason, "pending");
});

test("dispatch-t18: review envelope validates against ReviewAnalysisSchema cross-field consistency", async () => {
  // result=approved requires reviewed_commit_sha to be a valid git SHA
  // (7-40 hex chars); the seam enforces this by construction.
  const { fn } = recordingShellOutForApprovedMerged({
    reviewView: APPROVED_MERGED_VIEW,
  });
  const result = await dispatchT18FromPrReviewApprovedMerged(
    baseOptions({ shellOut: fn }),
  );
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  const { ReviewAnalysisSchema } = await import(
    "../../../lib/engine/envelope_impl/schemas.ts"
  );
  const validation = ReviewAnalysisSchema.safeParse(result.envelope.review_analysis);
  assert.equal(
    validation.success,
    true,
    `ReviewAnalysis must validate against the schema; got: ${JSON.stringify(result.envelope.review_analysis)}`,
  );
});