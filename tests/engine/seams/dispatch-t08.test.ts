// Ticket 02 seam tests (l3sf-github-tracker):
//
//   - proposeT08TransitionFromPrMerged(options): the typed T08 trigger
//     detector and envelope builder. Reads PR state via the same
//     injected `shellOut`, confirms the T08 trigger
//     (latest review APPROVED + mergeable MERGEABLE + mergedAt !== null —
//     the same condition `readPrReviewState` reports as "approved"),
//     builds the typed `human_gate` envelope that drives
//     `decide` (decision: approve_refinement; spec_version /
//     acceptance_criteria_version; merge commit SHA), posts the T08
//     Issue comment via `gh issue comment <n> --body <comment>`, and
//     auto-deletes the spec branch via
//     `git push origin --delete spec/<NN>-<slug>` (soft-fail).
//
// Side effects on the T08 path:
//   - Issue comment post failure is SOFT (logged, transition still applies).
//   - Spec branch deletion failure is SOFT (logged, transition still applies).
//
// Tests use a `shellOut` cassette (mirroring `intake-fetch.test.ts`) so
// the `gh` and `git` CLIs are never spawned in unit tests.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  proposeT08TransitionFromPrMerged,
} from "../../../lib/engine/seams/dispatch-t08.ts";
import type { GhPrReviewView } from "../../../lib/engine/seams/repository-gh.ts";

/** Build a `shellOut` stub that records every command for assertion.
 *  `stdoutFor(cmd)` returns the raw stdout string (NOT a wrapped object). */
function recordingShellOut(stdoutFor: (cmd: string) => string) {
  const recorded: string[] = [];
  const fn = async (cmd: string) => {
    recorded.push(cmd);
    return { stdout: stdoutFor(cmd) };
  };
  return { fn, recorded };
}

/** Merge commit SHA the tests use as the canonical fixture value. */
const MERGE_COMMIT_SHA = "abc1234567890abcdef1234567890abcdef1234";

/** `gh pr view --json mergeable,...mergedAt` cassette reply — review state. */
function reviewViewReply(view: GhPrReviewView): string {
  return JSON.stringify(view);
}

/** `gh pr view --json mergeCommit,mergedAt` cassette reply — merge SHA recovery. */
function mergeCommitReply(mergeSha: string, mergedAt: string): string {
  return JSON.stringify({
    mergeCommit: { oid: mergeSha },
    mergedAt,
  });
}

/** Build a cassette that returns the right reply for each `gh pr view`
 *  subcommand — the seam makes two reads (review state + merge SHA).
 *  Returns the raw stdout string (not a wrapped object). */
function ghApproveMergedCassette(opts?: {
  mergeCommitSha?: string;
  mergedAt?: string;
  reviewView?: GhPrReviewView;
}) {
  return (cmd: string): string => {
    if (/--json mergeCommit,mergedAt/.test(cmd)) {
      return mergeCommitReply(
        opts?.mergeCommitSha ?? MERGE_COMMIT_SHA,
        opts?.mergedAt ?? "2026-09-27T10:00:00Z",
      );
    }
    if (/^gh pr view /.test(cmd)) {
      return reviewViewReply(opts?.reviewView ?? APPROVED_MERGED_VIEW);
    }
    return "";
  };
}

const APPROVED_MERGED_VIEW: GhPrReviewView = {
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  state: "MERGED",
  mergedAt: "2026-09-27T10:00:00Z",
  reviews: [
    { state: "APPROVED", submittedAt: "2026-09-26T18:00:00Z" },
  ],
};

const TICKET_PATH =
  ".scratch/l3sf-github-tracker/issues/02-gh-tracker-t08-merge.md";
const SPEC_BRANCH = "spec/02-gh-tracker-t08-merge";

function baseOptions(opts?: {
  reviewView?: GhPrReviewView;
  mergeCommitSha?: string;
  mergedAt?: string;
  shellOut?: (cmd: string) => Promise<{ stdout: string }>;
  operationId?: string;
}) {
  const cassetteFn = ghApproveMergedCassette(opts ?? {});
  return {
    issueNumber: 42,
    root: "owner/repo",
    specVersion: "1.0.0",
    acceptanceCriteriaVersion: "1.1.0",
    operationId: opts?.operationId ?? "op-t08-001",
    ticketPath: TICKET_PATH,
    specBranch: SPEC_BRANCH,
    shellOut: opts?.shellOut ?? (async (cmd: string) => ({ stdout: cassetteFn(cmd) })),
  };
}

test("dispatch-t08: APPROVED + MERGEABLE + mergedAt fires T08 with `applied` kind", async () => {
  const result = await proposeT08TransitionFromPrMerged(baseOptions());
  assert.equal(result.kind, "applied");
});

test("dispatch-t08: T08 envelope is a typed human_gate envelope with decision=approve_refinement", async () => {
  const result = await proposeT08TransitionFromPrMerged(baseOptions());
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;

  assert.equal(result.envelope.kind, "human_gate");
  assert.equal(result.envelope.proposed_state, "ready-to-implement");
  assert.equal(result.envelope.current_state_observed, "spec-awaiting-human");
  assert.equal(result.envelope.operation_id, "op-t08-001");
  assert.equal(result.envelope.refine_approval.decision, "approve_refinement");
  assert.equal(result.envelope.refine_approval.spec_version, "1.0.0");
  assert.equal(result.envelope.refine_approval.acceptance_criteria_version, "1.1.0");
  assert.equal(result.envelope.ticket_id, TICKET_PATH);
  assert.equal(result.envelope.status, "succeeded");
  // An approval artifact is present so step 8 of orchestrator-decide.ts accepts it.
  assert.equal(result.envelope.output_artifacts.length, 1);
  assert.equal(result.envelope.output_artifacts[0]?.type, "approval");
});

test("dispatch-t08: applied result carries the merge commit SHA (== mergeCommit.oid)", async () => {
  const result = await proposeT08TransitionFromPrMerged(baseOptions());
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;
  assert.equal(result.mergeCommitSha, MERGE_COMMIT_SHA);
});

test("dispatch-t08: pending PR (no decisive review) does NOT fire T08", async () => {
  const view: GhPrReviewView = {
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    state: "OPEN",
    mergedAt: null,
    reviews: [{ state: "COMMENTED", submittedAt: "2026-09-26T17:00:00Z" }],
  };
  const { fn, recorded } = recordingShellOut((cmd) => {
    if (/^gh pr view /.test(cmd)) {
      return reviewViewReply(view);
    }
    return "";
  });

  const result = await proposeT08TransitionFromPrMerged(baseOptions({
    reviewView: view,
    shellOut: fn,
  }));

  assert.equal(result.kind, "not_applicable");
  // Only one command fired (the read), no Issue comment or branch delete.
  assert.equal(recorded.length, 1);
  assert.match(recorded[0] ?? "", /^gh pr view /);
});

test("dispatch-t08: changes_requested PR does NOT fire T08 (it is T09's path)", async () => {
  const view: GhPrReviewView = {
    mergeable: "MERGEABLE",
    mergeStateStatus: "DIRTY",
    state: "OPEN",
    mergedAt: null,
    reviews: [
      { state: "CHANGES_REQUESTED", submittedAt: "2026-09-26T18:00:00Z" },
    ],
  };
  const result = await proposeT08TransitionFromPrMerged(baseOptions({
    reviewView: view,
  }));
  assert.equal(result.kind, "not_applicable");
});

test("dispatch-t08: APPROVED but unmerged (mergedAt null) does NOT fire T08", async () => {
  // Approval recorded, but the PR has not actually merged yet — the seam
  // waits for the merge to land before advancing. T08 fires only on the
  // (APPROVED + MERGEABLE + mergedAt) tuple.
  const view: GhPrReviewView = {
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    state: "OPEN",
    mergedAt: null,
    reviews: [{ state: "APPROVED", submittedAt: "2026-09-26T18:00:00Z" }],
  };
  const result = await proposeT08TransitionFromPrMerged(baseOptions({
    reviewView: view,
  }));
  assert.equal(result.kind, "not_applicable");
});

test("dispatch-t08: parse failure surfaces a typed refusal (no comment + no branch delete)", async () => {
  const { fn, recorded } = recordingShellOut(() => "not-json-at-all{{{");

  const result = await proposeT08TransitionFromPrMerged(baseOptions({
    shellOut: fn,
  }));

  assert.equal(result.kind, "refused");
  // No side-effects fire on the refused path.
  assert.equal(recorded.length, 1);
  assert.match(recorded[0] ?? "", /^gh pr view /);
});

test("dispatch-t08: applied path runs `gh pr view` (review) then `gh pr view` (merge SHA) then `gh issue comment` then `git push origin --delete`", async () => {
  const { fn, recorded } = recordingShellOut(ghApproveMergedCassette());

  await proposeT08TransitionFromPrMerged(baseOptions({ shellOut: fn }));

  // Two `gh pr view` reads (review state + merge SHA recovery) followed by
  // the audit Issue comment + the spec branch delete.
  assert.equal(recorded.length, 4);
  assert.match(recorded[0] ?? "", /^gh pr view /);
  assert.match(recorded[0] ?? "", /--json mergeable,mergeStateStatus,reviews,state,mergedAt/);
  assert.match(recorded[1] ?? "", /^gh pr view /);
  assert.match(recorded[1] ?? "", /--json mergeCommit,mergedAt/);
  assert.match(recorded[2] ?? "", /^gh issue comment /);
  assert.match(
    recorded[3] ?? "",
    new RegExp(`^git push origin --delete ${SPEC_BRANCH.replace(/\//g, "\\/")}$`),
  );
});

test("dispatch-t08: Issue comment command shape — repo + issue number passed through", async () => {
  const { fn, recorded } = recordingShellOut(ghApproveMergedCassette());

  await proposeT08TransitionFromPrMerged({
    ...baseOptions({ shellOut: fn }),
    issueNumber: 99,
    root: "acme/widgets",
    specVersion: "2.0.0",
    acceptanceCriteriaVersion: "2.1.0",
    operationId: "op-t08-cmd",
    ticketPath: ".scratch/acme/issues/02-gh-tracker-t08-merge.md",
  });

  const commentCmd = recorded[2] ?? "";
  assert.match(commentCmd, /^gh issue comment /);
  assert.match(commentCmd, /--repo acme\/widgets/);
  assert.match(commentCmd, /\b99\b/);
  assert.match(commentCmd, /--body /);
});

test("dispatch-t08: Issue comment body carries T-number, decision, versions, merge SHA, operation_id", async () => {
  const { fn, recorded } = recordingShellOut(ghApproveMergedCassette());

  await proposeT08TransitionFromPrMerged({
    ...baseOptions({ shellOut: fn }),
    operationId: "op-t08-audit",
  });

  const commentCmd = recorded[2] ?? "";
  const bodyMatch = /--body\s+'(.*)'$/s.exec(commentCmd);
  assert.ok(bodyMatch !== null, `expected --body '<comment>' suffix, got: ${commentCmd}`);
  const body = bodyMatch?.[1] ?? "";
  assert.match(body, /\bT08\b/, `body must contain T08: ${body}`);
  assert.match(body, /\bapprove_refinement\b/, `body must contain decision: ${body}`);
  assert.match(body, /\b1\.0\.0\b/, `body must contain spec_version: ${body}`);
  assert.match(body, /\b1\.1\.0\b/, `body must contain acceptance_criteria_version: ${body}`);
  assert.match(
    body,
    new RegExp(`\\b${MERGE_COMMIT_SHA}\\b`),
    `body must contain merge commit SHA: ${body}`,
  );
  assert.match(body, /\bop-t08-audit\b/, `body must contain operation_id: ${body}`);
});

test("dispatch-t08: branch deletion failure is SOFT — applied result still returned, warning recorded", async () => {
  // The `git push --delete` call throws — earlier commands succeed.
  const recorded: string[] = [];
  const fn = async (cmd: string) => {
    recorded.push(cmd);
    if (/--json mergeCommit,mergedAt/.test(cmd)) {
      return { stdout: mergeCommitReply(MERGE_COMMIT_SHA, "2026-09-27T10:00:00Z") };
    }
    if (/^gh pr view /.test(cmd)) {
      return { stdout: reviewViewReply(APPROVED_MERGED_VIEW) };
    }
    if (/^git push origin --delete /.test(cmd)) {
      throw new Error("remote: protected branch hook declined");
    }
    return { stdout: "" };
  };

  const result = await proposeT08TransitionFromPrMerged(baseOptions({
    shellOut: fn,
    operationId: "op-t08-soft-delete",
  }));

  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;
  // Even on delete failure, the envelope is fully populated and ready for
  // the dispatch entry to consume.
  assert.equal(result.envelope.refine_approval.decision, "approve_refinement");
  assert.equal(result.mergeCommitSha, MERGE_COMMIT_SHA);
  // The branch-delete failure is recorded as a soft warning.
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0] ?? "", /branch delete failed/i);
});

test("dispatch-t08: Issue comment post failure is SOFT — applied result still returned, warning recorded", async () => {
  const recorded: string[] = [];
  const fn = async (cmd: string) => {
    recorded.push(cmd);
    if (/--json mergeCommit,mergedAt/.test(cmd)) {
      return { stdout: mergeCommitReply(MERGE_COMMIT_SHA, "2026-09-27T10:00:00Z") };
    }
    if (/^gh pr view /.test(cmd)) {
      return { stdout: reviewViewReply(APPROVED_MERGED_VIEW) };
    }
    if (/^gh issue comment /.test(cmd)) {
      throw new Error("gh: not authenticated");
    }
    // git push --delete still succeeds.
    return { stdout: "" };
  };

  const result = await proposeT08TransitionFromPrMerged(baseOptions({
    shellOut: fn,
    operationId: "op-t08-soft-comment",
  }));

  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;
  // The comment-post failure is recorded as a soft warning.
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0] ?? "", /issue comment post failed/i);
});

test("dispatch-t08: PR URL is recorded on the result (audit anchor)", async () => {
  const result = await proposeT08TransitionFromPrMerged(baseOptions());
  assert.equal(result.kind, "applied");
  if (result.kind !== "applied") return;
  assert.equal(result.prUrl, "https://github.com/owner/repo/pull/42");
});
