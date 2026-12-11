// Ticket 10 seam tests (l3sf-github-tracker) — the GitHub-path T19 dispatch.
//
//   - dispatchT19FromReviewDecisionRequiredMarker(options): the typed
//     T19 trigger detector and envelope builder. Reads PR-B review
//     bodies via `gh pr view --json reviews` (NEW surface —
//     `readPrReviewState` from ticket 01 doesn't surface the review
//     body), and when the latest non-dismissed review body contains
//     the `[decision-required]` marker, fires T19
//     (`ready-for-review` -> `awaiting-human-decision`). The marker
//     is the GH-side signal the reviewer raised a scope / risk /
//     security / compliance / design decision the implementer cannot
//     resolve unilaterally.
//
// PR review rationale is LINKED, NOT COPIED. The reviewer writes their
// rationale on the PR (where it has line context); the Issue comment is
// the audit anchor only — T-number, decision, marker signal,
// commit SHA, PR review URL, and operation_id. Reviewer prose never
// crosses into the ticket or the audit log via this path.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  dispatchT19FromReviewDecisionRequiredMarker,
} from "../../../lib/engine/seams/dispatch-t19.ts";

const ISSUE_NUMBER = 42;
const REPO = "acme/widgets";
const TICKET_PATH =
  ".scratch/l3sf-github-tracker/issues/06-gh-tracker-t11-implement-pr.md";
const COMMIT_SHA = "fedcba9876543210fedcba9876543210fedcba98";
const PR_REVIEW_URL = "https://github.com/acme/widgets/pull/99#pullrequestreview-7";
const PR_REVIEW_BODY_WITH_MARKER =
  "This change exposes a new external dependency.\n\n[decision-required]";
const PR_REVIEW_BODY_WITHOUT_MARKER =
  "LGTM, but please add a test for the edge case in line 42.";
const SPEC_VERSION = "1.0.0";
const AC_VERSION = "1.1.0";
const OPERATION_ID = "op-t19-001";

function makeShellOut(stdoutFor: (cmd: string) => string) {
  const recorded: string[] = [];
  const fn = async (cmd: string) => {
    recorded.push(cmd);
    return { stdout: stdoutFor(cmd) };
  };
  return { fn, recorded };
}

interface GhReviewEntry {
  state: string;
  submittedAt?: string;
  body?: string;
}

function reviewsReply(reviews: readonly GhReviewEntry[]): string {
  return JSON.stringify({ reviews });
}

const DECISION_REQUIRED_REVIEW: GhReviewEntry[] = [
  {
    state: "APPROVED",
    submittedAt: "2026-09-27T10:00:00Z",
    body: PR_REVIEW_BODY_WITH_MARKER,
  },
];

const PLAIN_REVIEW: GhReviewEntry[] = [
  {
    state: "APPROVED",
    submittedAt: "2026-09-27T10:00:00Z",
    body: PR_REVIEW_BODY_WITHOUT_MARKER,
  },
];

const DISMISSED_MARKER_REVIEW: GhReviewEntry[] = [
  // Dismissed reviews are ignored — they don't decide.
  {
    state: "DISMISSED",
    submittedAt: "2026-09-26T15:00:00Z",
    body: "Stale concern.\n\n[decision-required]",
  },
  // Latest non-dismissed review carries no marker.
  {
    state: "APPROVED",
    submittedAt: "2026-09-27T10:00:00Z",
    body: PR_REVIEW_BODY_WITHOUT_MARKER,
  },
];

function recordingShellOutForReviews(reviews: readonly GhReviewEntry[]) {
  return makeShellOut((cmd) => {
    if (/--json reviews/.test(cmd)) {
      return reviewsReply(reviews);
    }
    return "";
  });
}

function baseOptions(opts?: {
  reviews?: readonly GhReviewEntry[];
  shellOut?: (cmd: string) => Promise<{ stdout: string }>;
  operationId?: string;
  prReviewUrl?: string;
}) {
  const reviews = opts?.reviews ?? DECISION_REQUIRED_REVIEW;
  const cassetteFn = (cmd: string) => {
    if (/--json reviews/.test(cmd)) {
      return reviewsReply(reviews);
    }
    return "";
  };
  return {
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    ticketPath: TICKET_PATH,
    commitSha: COMMIT_SHA,
    specVersion: SPEC_VERSION,
    acceptanceCriteriaVersion: AC_VERSION,
    operationId: opts?.operationId ?? OPERATION_ID,
    prReviewUrl: opts?.prReviewUrl ?? PR_REVIEW_URL,
    shellOut: opts?.shellOut ?? (async (cmd: string) => ({ stdout: cassetteFn(cmd) })),
  };
}

test("dispatch-t19: [decision-required] review body fires T19 with `applied` kind", async () => {
  const result = await dispatchT19FromReviewDecisionRequiredMarker(baseOptions());
  assert.equal(result.kind, "applied");
});

test("dispatch-t19: T19 envelope is a typed human_gate envelope with decision=free_form_decision", async () => {
  const result = await dispatchT19FromReviewDecisionRequiredMarker(baseOptions());
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  assert.equal(result.envelope.kind, "human_gate");
  assert.equal(result.envelope.refine_approval.decision, "free_form_decision");
  assert.equal(result.envelope.refine_approval.spec_version, SPEC_VERSION);
  assert.equal(result.envelope.refine_approval.acceptance_criteria_version, AC_VERSION);
  // PR review URL is linked on the rationale, not the reviewer's prose.
  assert.equal(result.envelope.refine_approval.rationale, PR_REVIEW_URL);
});

test("dispatch-t19: T19 envelope routes to awaiting-human-decision (T19) with current_state_observed ready-for-review", async () => {
  const result = await dispatchT19FromReviewDecisionRequiredMarker(baseOptions());
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  assert.equal(result.envelope.proposed_state, "awaiting-human-decision");
  assert.equal(result.envelope.current_state_observed, "ready-for-review");
});

test("dispatch-t19: T19 envelope carries an approval output_artifact (step 8 of decide requires it)", async () => {
  const result = await dispatchT19FromReviewDecisionRequiredMarker(baseOptions());
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  const approvalArtifacts = result.envelope.output_artifacts.filter(
    (a) => a.type === "approval",
  );
  assert.ok(
    approvalArtifacts.length >= 1,
    `must include at least one approval artifact; got ${JSON.stringify(result.envelope.output_artifacts)}`,
  );
});

test("dispatch-t19: T19 Issue comment records T-number, decision, marker signal, commit_sha, versions, PR review URL, operation_id", async () => {
  const { fn, recorded } = recordingShellOutForReviews(DECISION_REQUIRED_REVIEW);
  await dispatchT19FromReviewDecisionRequiredMarker(baseOptions({ shellOut: fn }));

  const commentCmds = recorded.filter((cmd) => /^gh issue comment /.test(cmd));
  assert.equal(commentCmds.length, 1);
  const body = commentCmds[0] ?? "";

  assert.match(body, /\bT19\b/, `must contain T19: ${body}`);
  assert.match(body, /\bfree_form_decision\b/, `must contain free_form_decision: ${body}`);
  // The marker signal surfaces in the audit comment so a human reviewer
  // can immediately see what triggered the routing.
  assert.match(body, /\[decision-required\]/, `must contain the marker signal: ${body}`);
  assert.match(body, new RegExp(`\\b${COMMIT_SHA}\\b`), `must contain commit_sha: ${body}`);
  assert.match(body, new RegExp(`\\b${SPEC_VERSION}\\b`), `must contain spec_version: ${body}`);
  assert.match(body, new RegExp(`\\b${AC_VERSION}\\b`), `must contain acceptance_criteria_version: ${body}`);
  assert.match(
    body,
    new RegExp(PR_REVIEW_URL.replace(/\//g, "\\/")),
    `must contain PR review URL: ${body}`,
  );
  assert.match(body, new RegExp(`\\b${OPERATION_ID}\\b`), `must contain operation_id: ${body}`);
});

test("dispatch-t19: implementation branch is NOT deleted on T19 (a human will revisit)", async () => {
  const { fn, recorded } = recordingShellOutForReviews(DECISION_REQUIRED_REVIEW);
  await dispatchT19FromReviewDecisionRequiredMarker(baseOptions({ shellOut: fn }));

  const deleteCmds = recorded.filter((cmd) => /^git push origin --delete /.test(cmd));
  assert.equal(
    deleteCmds.length,
    0,
    `T19 must NOT delete the implementation branch; got: ${deleteCmds.join(", ")}`,
  );
});

test("dispatch-t19: Issue-comment post failure is SOFT — applied result still returned, warning recorded", async () => {
  const { fn } = recordingShellOutForReviews(DECISION_REQUIRED_REVIEW);
  const wrapped = async (cmd: string) => {
    if (/^gh issue comment /.test(cmd)) {
      throw new Error("gh: not authenticated");
    }
    return fn(cmd);
  };

  const result = await dispatchT19FromReviewDecisionRequiredMarker(
    baseOptions({ shellOut: wrapped }),
  );
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;
  assert.ok(
    result.warnings.some((w) => /issue comment post failed/i.test(w)),
    `warnings must include issue comment post failure; got ${result.warnings.join(", ")}`,
  );
});

test("dispatch-t19: review body without marker returns no_transition (T17/T18 paths own the non-marker case)", async () => {
  const result = await dispatchT19FromReviewDecisionRequiredMarker(
    baseOptions({ reviews: PLAIN_REVIEW }),
  );
  assert.equal(result.kind, "no_transition");
  if (result.kind !== "no_transition") return;
  assert.equal(result.signal, "none");
});

test("dispatch-t19: dismissed review with marker is ignored — no_transition when latest non-dismissed lacks the marker", async () => {
  // The dismissed review carries the marker, but `readPrReviewState`'s
  // shape (and our seam's filter) ignores dismissed reviews. The latest
  // non-dismissed review's body has no marker.
  const result = await dispatchT19FromReviewDecisionRequiredMarker(
    baseOptions({ reviews: DISMISSED_MARKER_REVIEW }),
  );
  assert.equal(result.kind, "no_transition");
  if (result.kind !== "no_transition") return;
  assert.equal(result.signal, "none");
});

test("dispatch-t19: gh pr view parse failure returns refused", async () => {
  const { fn } = makeShellOut((cmd) => {
    if (/--json reviews/.test(cmd)) {
      return "Usage: gh pr view [...]";
    }
    return "";
  });
  const result = await dispatchT19FromReviewDecisionRequiredMarker(
    baseOptions({ shellOut: fn }),
  );
  assert.equal(result.kind, "refused");
  if (result.kind !== "refused") return;
  assert.match(result.reason, /JSON|unexpected shape|review/i);
});

test("dispatch-t19: empty reviews array returns no_transition", async () => {
  const result = await dispatchT19FromReviewDecisionRequiredMarker(
    baseOptions({ reviews: [] }),
  );
  assert.equal(result.kind, "no_transition");
  if (result.kind !== "no_transition") return;
  assert.equal(result.signal, "none");
});

test("dispatch-t19: PR review URL is recorded verbatim on the audit comment", async () => {
  const { fn, recorded } = recordingShellOutForReviews(DECISION_REQUIRED_REVIEW);
  await dispatchT19FromReviewDecisionRequiredMarker(
    baseOptions({ shellOut: fn, prReviewUrl: "https://example.test/custom-url" }),
  );

  const commentCmds = recorded.filter((cmd) => /^gh issue comment /.test(cmd));
  assert.equal(commentCmds.length, 1);
  assert.match(
    commentCmds[0] ?? "",
    /https:\/\/example\.test\/custom-url/,
  );
});

test("dispatch-t19: marker detection is case-insensitive on the literal tag", async () => {
  // Reviewers may type `[DECISION-REQUIRED]` or `[Decision-Required]`;
  // the seam accepts any case of the marker tag.
  const result = await dispatchT19FromReviewDecisionRequiredMarker(
    baseOptions({
      reviews: [
        {
          state: "APPROVED",
          submittedAt: "2026-09-27T10:00:00Z",
          body: "Concern about auth.\n\n[DECISION-REQUIRED]",
        },
      ],
    }),
  );
  assert.equal(result.kind, "applied");
});