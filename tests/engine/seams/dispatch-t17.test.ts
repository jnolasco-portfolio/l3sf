// Ticket 08 seam tests (l3sf-github-tracker) — the GitHub-path T17 dispatch.
//
//   - dispatchT17FromPrChangesRequested(options): the typed T17 trigger
//     detector and envelope builder. Reads PR-B review state via the same
//     injected `shellOut` (ticket 01's `readPrReviewState`), confirms the
//     T17 trigger (the latest non-dismissed review is `CHANGES_REQUESTED`),
//     builds the typed `human_gate` envelope that drives `decide`
//     (decision: request_changes; spec_version / acceptance_criteria_version;
//     PR review URL), posts the T17 Issue comment via
//     `gh issue comment <n> --body <comment>`, and auto-deletes the
//     implementation branch via `git push origin --delete ticket/<NN>-<slug>`
//     (soft-fail — neither side-effect failure may abort the transition).
//
// Side effects on the T17 path:
//   - Issue comment post failure is SOFT (logged, transition still applies).
//   - Implementation branch deletion failure is SOFT (logged, transition
//     still applies).
//
// Mirrors `dispatch-t08.ts` (the spec-side counterpart) but reads PR-B
// (not PR-A), routes on `CHANGES_REQUESTED` (not `APPROVED + merged`),
// and deletes the implementation branch (not the spec branch).
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  dispatchT17FromPrChangesRequested,
} from "../../../lib/engine/seams/dispatch-t17.ts";
import type { GhPrReviewView } from "../../../lib/engine/seams/repository-gh.ts";

const ISSUE_NUMBER = 42;
const REPO = "acme/widgets";
const TICKET_PATH =
  ".scratch/l3sf-github-tracker/issues/06-gh-tracker-t11-implement-pr.md";
const IMPLEMENTATION_BRANCH = "ticket/06-gh-tracker-t11-implement-pr";
const PR_REVIEW_URL = "https://github.com/acme/widgets/pull/99#pullrequestreview-7";
const COMMIT_SHA = "fedcba9876543210fedcba9876543210fedcba98";
const SPEC_VERSION = "1.0.0";
const AC_VERSION = "1.1.0";
const OPERATION_ID = "op-t17-001";

function makeShellOut(stdoutFor: (cmd: string) => string) {
  const recorded: string[] = [];
  const fn = async (cmd: string) => {
    recorded.push(cmd);
    return { stdout: stdoutFor(cmd) };
  };
  return { fn, recorded };
}

/** Build a recording shellOut whose `gh pr view` reply is the supplied JSON
 *  and whose every other command returns empty stdout. Used by tests that
 *  need to assert the side-effect ordering (comment + branch-delete) while
 *  still letting `readPrReviewState` parse the review view. */
function recordingShellOutWithReviewView(view: GhPrReviewView) {
  return makeShellOut((cmd) => {
    if (/^gh pr view /.test(cmd)) {
      return JSON.stringify(view);
    }
    return "";
  });
}

const CHANGES_REQUESTED_VIEW: GhPrReviewView = {
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  state: "OPEN",
  mergedAt: null,
  reviews: [
    {
      state: "APPROVED",
      submittedAt: "2026-09-26T18:00:00Z",
    },
    {
      state: "CHANGES_REQUESTED",
      submittedAt: "2026-09-27T10:00:00Z",
    },
  ],
};

const APPROVED_VIEW: GhPrReviewView = {
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  state: "MERGED",
  mergedAt: "2026-09-27T10:00:00Z",
  reviews: [
    {
      state: "APPROVED",
      submittedAt: "2026-09-27T10:00:00Z",
    },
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

function reviewViewReply(view: GhPrReviewView): string {
  return JSON.stringify(view);
}

function changesRequestedCassette(opts?: { reviewView?: GhPrReviewView }) {
  return (cmd: string): string => {
    if (/^gh pr view /.test(cmd)) {
      return reviewViewReply(opts?.reviewView ?? CHANGES_REQUESTED_VIEW);
    }
    return "";
  };
}

function baseOptions(opts?: {
  reviewView?: GhPrReviewView;
  shellOut?: (cmd: string) => Promise<{ stdout: string }>;
  operationId?: string;
  prReviewUrl?: string;
}) {
  const cassetteFn = changesRequestedCassette({ reviewView: opts?.reviewView });
  return {
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    ticketPath: TICKET_PATH,
    implementationBranch: IMPLEMENTATION_BRANCH,
    commitSha: COMMIT_SHA,
    specVersion: SPEC_VERSION,
    acceptanceCriteriaVersion: AC_VERSION,
    operationId: opts?.operationId ?? OPERATION_ID,
    prReviewUrl: opts?.prReviewUrl ?? PR_REVIEW_URL,
    shellOut: opts?.shellOut ?? (async (cmd: string) => ({ stdout: cassetteFn(cmd) })),
  };
}

test("dispatch-t17: CHANGES_REQUESTED fires T17 with `applied` kind", async () => {
  const result = await dispatchT17FromPrChangesRequested(baseOptions());
  assert.equal(result.kind, "applied");
});

test("dispatch-t17: T17 envelope is a typed human_gate envelope with decision=request_changes", async () => {
  const result = await dispatchT17FromPrChangesRequested(baseOptions());
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  assert.equal(result.envelope.kind, "human_gate");
  assert.equal(result.envelope.refine_approval.decision, "request_changes");
  assert.equal(result.envelope.refine_approval.spec_version, SPEC_VERSION);
  assert.equal(result.envelope.refine_approval.acceptance_criteria_version, AC_VERSION);
  // PR review URL is linked on the rationale, not the reviewer's prose.
  assert.equal(result.envelope.refine_approval.rationale, PR_REVIEW_URL);
});

test("dispatch-t17: T17 envelope routes to ready-to-implement (T17) with current_state_observed ready-for-review", async () => {
  const result = await dispatchT17FromPrChangesRequested(baseOptions());
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  assert.equal(result.envelope.proposed_state, "ready-to-implement");
  assert.equal(result.envelope.current_state_observed, "ready-for-review");
});

test("dispatch-t17: T17 envelope carries an approval output_artifact (step 8 of decide requires it)", async () => {
  const result = await dispatchT17FromPrChangesRequested(baseOptions());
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

test("dispatch-t17: T17 Issue comment records T-number, decision, commit_sha, versions, PR review URL, operation_id", async () => {
  const { fn, recorded } = recordingShellOutWithReviewView(CHANGES_REQUESTED_VIEW);
  await dispatchT17FromPrChangesRequested(baseOptions({ shellOut: fn }));

  const commentCmds = recorded.filter((cmd) => /^gh issue comment /.test(cmd));
  assert.equal(commentCmds.length, 1);
  const body = commentCmds[0] ?? "";

  assert.match(body, /\bT17\b/, `must contain T17: ${body}`);
  assert.match(body, /\brequest_changes\b/, `must contain request_changes decision: ${body}`);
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

test("dispatch-t17: after T17 fires, L3SF deletes the implementation branch via git push origin --delete", async () => {
  const { fn, recorded } = recordingShellOutWithReviewView(CHANGES_REQUESTED_VIEW);
  await dispatchT17FromPrChangesRequested(baseOptions({ shellOut: fn }));

  const deleteCmds = recorded.filter((cmd) => /^git push origin --delete /.test(cmd));
  assert.equal(deleteCmds.length, 1);
  assert.match(
    deleteCmds[0] ?? "",
    new RegExp(`git push origin --delete ${IMPLEMENTATION_BRANCH.replace(/\//g, "\\/")}$`),
  );
});

test("dispatch-t17: branch-deletion failure is SOFT — applied result still returned, warning recorded", async () => {
  const { fn } = recordingShellOutWithReviewView(CHANGES_REQUESTED_VIEW);
  // Wrap so git push --delete throws.
  const wrapped = async (cmd: string) => {
    if (/^git push origin --delete /.test(cmd)) {
      throw new Error("remote ref does not exist");
    }
    return fn(cmd);
  };

  const result = await dispatchT17FromPrChangesRequested(baseOptions({ shellOut: wrapped }));
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0] ?? "", /branch delete failed/i);
});

test("dispatch-t17: Issue-comment post failure is SOFT — applied result still returned, warning recorded", async () => {
  const { fn } = recordingShellOutWithReviewView(CHANGES_REQUESTED_VIEW);
  const wrapped = async (cmd: string) => {
    if (/^gh issue comment /.test(cmd)) {
      throw new Error("gh: not authenticated");
    }
    return fn(cmd);
  };

  const result = await dispatchT17FromPrChangesRequested(baseOptions({ shellOut: wrapped }));
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;
  assert.ok(
    result.warnings.some((w) => /issue comment post failed/i.test(w)),
    `warnings must include issue comment post failure; got ${result.warnings.join(", ")}`,
  );
});

test("dispatch-t17: APPROVED review (T18 path) returns no_transition", async () => {
  const result = await dispatchT17FromPrChangesRequested(
    baseOptions({ reviewView: APPROVED_VIEW }),
  );
  assert.equal(result.kind, "no_transition");
  if (result.kind !== "no_transition") return;
  assert.equal(result.reason, "approved");
});

test("dispatch-t17: pending review returns no_transition", async () => {
  const result = await dispatchT17FromPrChangesRequested(
    baseOptions({ reviewView: PENDING_VIEW }),
  );
  assert.equal(result.kind, "no_transition");
  if (result.kind !== "no_transition") return;
  assert.equal(result.reason, "pending");
});

test("dispatch-t17: closed PR without merge returns no_transition", async () => {
  const result = await dispatchT17FromPrChangesRequested(
    baseOptions({ reviewView: CLOSED_WITHOUT_MERGE_VIEW }),
  );
  assert.equal(result.kind, "no_transition");
  if (result.kind !== "no_transition") return;
  assert.equal(result.reason, "closed_without_merge");
});

test("dispatch-t17: readPrReviewState parse failure returns refused", async () => {
  const { fn } = makeShellOut((cmd) => {
    if (/^gh pr view /.test(cmd)) {
      return "Usage: gh pr view [...]";
    }
    return "";
  });

  const result = await dispatchT17FromPrChangesRequested(baseOptions({ shellOut: fn }));
  assert.equal(result.kind, "refused");
  if (result.kind !== "refused") return;
  assert.match(result.reason, /readPrReviewState|parse/i);
});

test("dispatch-t17: PR review URL is recorded verbatim on the audit comment", async () => {
  // The PR review URL is the rationale the audit anchor surfaces. The
  // audit log joins back to PR-B via this URL — the reviewer's prose
  // stays on the PR (where it has line context).
  const { fn, recorded } = recordingShellOutWithReviewView(CHANGES_REQUESTED_VIEW);
  await dispatchT17FromPrChangesRequested(
    baseOptions({ shellOut: fn, prReviewUrl: "https://example.test/custom-url" }),
  );

  const commentCmds = recorded.filter((cmd) => /^gh issue comment /.test(cmd));
  assert.equal(commentCmds.length, 1);
  assert.match(
    commentCmds[0] ?? "",
    /https:\/\/example\.test\/custom-url/,
  );
});