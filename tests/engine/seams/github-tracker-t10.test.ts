// Ticket 04 — GitHub tracker T10 (reject refinement) seam.
//
// The dispatch entry (`dispatchGitHubTrackerT10`) consumes the typed
// `readPrReviewState` from ticket 01 and, when the PR is closed
// WITHOUT being merged, proposes a `human_gate` envelope carrying
// T10 (`spec-awaiting-human` → `wontfix`). The envelope records:
//   - T-number ("T10")  — bound by `decide` once applied
//   - decision (`reject`)  — drives the spec-gate route lookup
//   - spec_version + acceptance_criteria_version  — exact versions
//     being rejected
//   - PR URL (for traceability back to PR-A)  — the close event IS
//     the signal, not reviewer prose
//   - operation_id — correlates the dispatch poll tick to the audit
//     event
//
// The T10 trigger is exclusive: PR `state === "CLOSED"` AND
// `mergedAt === null`. A MERGED PR stays on the T08 path (ticket 02)
// even though GitHub closes merged PRs — `mergedAt` stays non-null
// there and `readPrReviewState` returns `approved`. This test pins
// the merged-then-closed invariant.
//
// The spec branch is NOT deleted on the T10 path. Close-without-merge
// leaves the branch for human cleanup; L3SF never issues
// `git push origin --delete` from this seam. The test records every
// command the seam issues and asserts no branch-deletion ever fires.
//
// The seam is test-friendly: callers pass a `shellOut` cassette so
// neither `gh pr view` nor `gh issue comment` are invoked in unit
// tests.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  applyT10Transition,
  buildT10AuditCommentBody,
  buildT10Envelope,
  dispatchGitHubTrackerT10,
  postT10AuditAnchor,
  type GitHubTrackerT10ShellOut,
} from "../../../lib/engine/seams/github-tracker-t10.ts";
import type { GhPrReviewView } from "../../../lib/engine/seams/repository-gh.ts";

const SPEC_VERSION = "spec-v1";
const AC_VERSION = "ac-v1";
const REPO = "owner/repo";
const ISSUE_NUMBER = 42;
const PR_URL = "https://github.com/owner/repo/pull/42";

/** Build a `shellOut` cassette that replays a single JSON response for `gh pr view`. */
function prViewCassette(stdout: string): GitHubTrackerT10ShellOut {
  const captured: string[] = [];
  const fn = (async (cmd: string) => {
    captured.push(cmd);
    return { stdout };
  }) as GitHubTrackerT10ShellOut;
  (fn as unknown as { getCaptured: () => string[] }).getCaptured = () => [...captured];
  return fn;
}

/** Build a `shellOut` that records every command and surfaces them for assertion. */
function recordingShellOut(perCommand: Record<string, string>): GitHubTrackerT10ShellOut {
  const captured: string[] = [];
  const fn = (async (cmd: string) => {
    captured.push(cmd);
    for (const [prefix, stdout] of Object.entries(perCommand)) {
      if (cmd.includes(prefix)) return { stdout };
    }
    // No fixture matched — the recording shellOut is for assertions
    // about which commands are issued, not for validating responses.
    // Return an empty stdout so callers that do not assert on the
    // response body (e.g. `postT10AuditAnchor`) still complete.
    return { stdout: "" };
  }) as GitHubTrackerT10ShellOut;
  (fn as unknown as { getCaptured: () => string[] }).getCaptured = () => [...captured];
  return fn;
}

function prViewJson(args: {
  state: "OPEN" | "CLOSED" | "MERGED";
  mergedAt: string | null;
  reviews: GhPrReviewView["reviews"];
}): string {
  return JSON.stringify({
    mergeable: "UNKNOWN",
    mergeStateStatus: "",
    state: args.state,
    mergedAt: args.mergedAt,
    reviews: args.reviews,
  });
}

test("github-tracker-t10: T10 proposal — PR CLOSED + mergedAt null fires T10 with reject decision", async () => {
  const cassette = prViewCassette(
    prViewJson({
      state: "CLOSED",
      mergedAt: null,
      reviews: [],
    }),
  );
  const outcome = await dispatchGitHubTrackerT10({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    specMetadata: {
      spec_version: SPEC_VERSION,
      acceptance_criteria_version: AC_VERSION,
    },
    shellOut: cassette,
  });

  assert.equal(outcome.kind, "t10_proposed");
  if (outcome.kind !== "t10_proposed") return;

  // Envelope carries the spec-gate decision; the engine's decide() reads
  // these exact fields to route to T10 and to enforce the spec-version
  // guard at step 9d.
  assert.equal(outcome.envelope.kind, "human_gate");
  assert.equal(outcome.envelope.proposed_state, "wontfix");
  assert.equal(outcome.envelope.current_state_observed, "spec-awaiting-human");
  assert.equal(outcome.envelope.refine_approval.decision, "reject");
  assert.equal(outcome.envelope.refine_approval.spec_version, SPEC_VERSION);
  assert.equal(
    outcome.envelope.refine_approval.acceptance_criteria_version,
    AC_VERSION,
  );
  // PR URL is recorded for traceability; the engine never copies
  // reviewer prose (the close event IS the signal).
  assert.match(outcome.envelope.refine_approval.rationale, new RegExp(PR_URL.replace(/\//g, "\\/")));
  assert.match(outcome.envelope.operation_id, /^op-gh-t10-/);

  // PR URL is exposed at the outcome level so the dispatch entry can
  // log / forward it.
  assert.equal(outcome.prUrl, PR_URL);
});

test("github-tracker-t10: MERGED PR (merged-then-closed) does NOT fire T10 — T08 owns the merge path", async () => {
  // Ticket 04 acceptance criterion #4: "merged-then-closed correctly
  // maps to T08 (not T10)". GitHub closes a merged PR (state=MERGED,
  // mergedAt stays non-null); `readPrReviewState` returns `approved`,
  // and the T10 dispatch entry refuses to propose T10 so the T08 arm
  // (ticket 02) owns the merge event.
  const cassette = prViewCassette(
    JSON.stringify({
      mergeable: "MERGEABLE",
      mergeStateStatus: "CLEAN",
      state: "MERGED",
      mergedAt: "2026-09-27T10:00:00Z",
      reviews: [{ state: "APPROVED", submittedAt: "2026-09-26T18:00:00Z" }],
    }),
  );
  const outcome = await dispatchGitHubTrackerT10({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    specMetadata: {
      spec_version: SPEC_VERSION,
      acceptance_criteria_version: AC_VERSION,
    },
    shellOut: cassette,
  });

  assert.equal(outcome.kind, "no_transition");
  if (outcome.kind !== "no_transition") return;
  assert.equal(outcome.reason, "approved");
});

test("github-tracker-t10: OPEN PR with CHANGES_REQUESTED does NOT fire T10 — T09 owns the changes-requested path", async () => {
  // The T09 dispatch entry (ticket 03) fires for CHANGES_REQUESTED.
  // The T10 entry stays out of the way: closed_without_merge is the
  // only path the T10 arm responds to.
  const cassette = prViewCassette(
    prViewJson({
      state: "OPEN",
      mergedAt: null,
      reviews: [{ state: "CHANGES_REQUESTED", submittedAt: "2026-09-26T18:00:00Z" }],
    }),
  );
  const outcome = await dispatchGitHubTrackerT10({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    specMetadata: {
      spec_version: SPEC_VERSION,
      acceptance_criteria_version: AC_VERSION,
    },
    shellOut: cassette,
  });
  assert.equal(outcome.kind, "no_transition");
  if (outcome.kind !== "no_transition") return;
  assert.equal(outcome.reason, "changes_requested");
});

test("github-tracker-t10: pending PR does NOT fire T10", async () => {
  const cassette = prViewCassette(
    prViewJson({
      state: "OPEN",
      mergedAt: null,
      reviews: [],
    }),
  );
  const outcome = await dispatchGitHubTrackerT10({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    specMetadata: {
      spec_version: SPEC_VERSION,
      acceptance_criteria_version: AC_VERSION,
    },
    shellOut: cassette,
  });
  assert.equal(outcome.kind, "no_transition");
  if (outcome.kind !== "no_transition") return;
  assert.equal(outcome.reason, "pending");
});

test("github-tracker-t10: parse failure surfaces as a typed refusal — does not throw, does not propose T10", async () => {
  const cassette = prViewCassette("not-json-at-all{{{");
  const outcome = await dispatchGitHubTrackerT10({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    specMetadata: {
      spec_version: SPEC_VERSION,
      acceptance_criteria_version: AC_VERSION,
    },
    shellOut: cassette,
  });
  assert.equal(outcome.kind, "refused");
  if (outcome.kind !== "refused") return;
  assert.equal(outcome.refusal.kind, "parse_failure");
  assert.equal(outcome.refusal.issueNumber, ISSUE_NUMBER);
});

test("github-tracker-t10: comment body carries T-number, decision, versions, PR URL, operation_id", async () => {
  const cassette = prViewCassette(
    prViewJson({
      state: "CLOSED",
      mergedAt: null,
      reviews: [],
    }),
  );
  const outcome = await dispatchGitHubTrackerT10({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    specMetadata: {
      spec_version: SPEC_VERSION,
      acceptance_criteria_version: AC_VERSION,
    },
    shellOut: cassette,
    operationId: "op-gh-t10-fixture",
  });
  assert.equal(outcome.kind, "t10_proposed");
  if (outcome.kind !== "t10_proposed") return;
  // The T10 Issue comment is the audit anchor: T-number, decision,
  // versions, PR URL, operation_id. The body is what the seam passes
  // to `gh issue comment <n> --body <body>`.
  assert.match(outcome.commentBody, /\bT10\b/);
  assert.match(outcome.commentBody, /\breject\b/);
  assert.match(outcome.commentBody, new RegExp(SPEC_VERSION));
  assert.match(outcome.commentBody, new RegExp(AC_VERSION));
  assert.match(outcome.commentBody, new RegExp(PR_URL.replace(/\//g, "\\/")));
  assert.match(outcome.commentBody, /\bop-gh-t10-fixture\b/);
});

test("github-tracker-t10: postT10AuditAnchor shells out `gh issue comment <n> --body <body>`", async () => {
  const shellOut = recordingShellOut({});
  await postT10AuditAnchor({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    body: "the-audit-body",
    shellOut,
  });
  const captured = (shellOut as unknown as { getCaptured: () => string[] }).getCaptured();
  assert.equal(captured.length, 1);
  const cmd = captured[0] ?? "";
  assert.match(cmd, /^gh issue comment /);
  assert.match(cmd, new RegExp(`\\b${ISSUE_NUMBER}\\b`));
  assert.match(cmd, /--repo owner\/repo/);
  assert.match(cmd, /--body /);
  // The audit body is a shell argument; assert it round-trips.
  assert.match(cmd, /the-audit-body/);
});

test("github-tracker-t10: buildT10AuditCommentBody — pure, deterministic", () => {
  const body = buildT10AuditCommentBody({
    specVersion: SPEC_VERSION,
    acceptanceCriteriaVersion: AC_VERSION,
    prUrl: PR_URL,
    operationId: "op-gh-t10-fixture",
  });
  // The body is the canonical audit anchor for the Issue comment. The
  // test pins its shape so a future refactor doesn't silently drop the
  // T-number, decision, versions, PR URL, or operation_id.
  assert.match(body, /\bT10\b/);
  assert.match(body, /\breject\b/);
  assert.match(body, new RegExp(SPEC_VERSION));
  assert.match(body, new RegExp(AC_VERSION));
  assert.match(body, new RegExp(PR_URL.replace(/\//g, "\\/")));
  assert.match(body, /\bop-gh-t10-fixture\b/);
});

test("github-tracker-t10: buildT10Envelope — pure, deterministic for downstream decide()", () => {
  const env = buildT10Envelope({
    ticketPath: `${REPO}#${ISSUE_NUMBER}`,
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    specMetadata: {
      spec_version: SPEC_VERSION,
      acceptance_criteria_version: AC_VERSION,
    },
    prUrl: PR_URL,
    operationId: "op-gh-t10-fixture",
  });
  assert.equal(env.kind, "human_gate");
  assert.equal(env.operation_id, "op-gh-t10-fixture");
  assert.equal(env.proposed_state, "wontfix");
  assert.equal(env.current_state_observed, "spec-awaiting-human");
  assert.equal(env.refine_approval.decision, "reject");
  assert.equal(env.refine_approval.spec_version, SPEC_VERSION);
  assert.equal(env.refine_approval.acceptance_criteria_version, AC_VERSION);
  assert.match(env.refine_approval.rationale, new RegExp(PR_URL.replace(/\//g, "\\/")));
});

test("github-tracker-t10: branch is NOT deleted — no git push --delete ever issued", async () => {
  // Ticket 04 acceptance criterion #3: the spec branch is NOT deleted
  // on the close-without-merge path. The seam must NEVER call
  // `git push origin --delete` (or any branch-deletion command).
  // Record every command issued on the apply path (dispatch +
  // postT10AuditAnchor) and assert no branch-deletion patterns appear.
  const shellOut = recordingShellOut({
    "gh pr view": prViewJson({
      state: "CLOSED",
      mergedAt: null,
      reviews: [],
    }),
  });
  const outcome = await dispatchGitHubTrackerT10({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    specMetadata: {
      spec_version: SPEC_VERSION,
      acceptance_criteria_version: AC_VERSION,
    },
    shellOut,
    operationId: "op-gh-t10-fixture",
  });
  assert.equal(outcome.kind, "t10_proposed");
  if (outcome.kind !== "t10_proposed") return;

  await postT10AuditAnchor({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    body: outcome.commentBody,
    shellOut,
  });

  const captured = (shellOut as unknown as { getCaptured: () => string[] }).getCaptured();
  for (const cmd of captured) {
    assert.doesNotMatch(cmd, /git push.*--delete/, `T10 path must not delete branches: ${cmd}`);
    assert.doesNotMatch(cmd, /git branch.*-D/, `T10 path must not delete branches: ${cmd}`);
    assert.doesNotMatch(cmd, /git push origin --delete/, `T10 path must not delete branches: ${cmd}`);
  }
});

test("github-tracker-t10: applyT10Transition — T10 leaves ticket in wontfix", async () => {
  const { mkdtempSync, readFileSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");

  const cassette = prViewCassette(
    prViewJson({
      state: "CLOSED",
      mergedAt: null,
      reviews: [],
    }),
  );

  const dir = mkdtempSync(join(tmpdir(), "gh-t10-"));
  const ticketPath = join(dir, "01-foo.md");
  try {
    const ticketContent = [
      "Status: spec-awaiting-human",
      "",
      "# 01: foo",
      "",
      "Some body.",
      "",
      "## Audit",
      "",
    ].join("\n");
    writeFileSync(ticketPath, ticketContent, "utf8");

    const outcome = await dispatchGitHubTrackerT10({
      issueNumber: ISSUE_NUMBER,
      repo: REPO,
      specMetadata: {
        spec_version: SPEC_VERSION,
        acceptance_criteria_version: AC_VERSION,
      },
      shellOut: cassette,
      operationId: "op-gh-t10-fixture",
    });
    assert.equal(outcome.kind, "t10_proposed");
    if (outcome.kind !== "t10_proposed") return;

    let counter = 0;
    const applied = await applyT10Transition({
      ticketPath,
      envelope: outcome.envelope,
      actor: { actorType: "agent", actorId: "l3sf-github-tracker-t10" },
      generateEventId: () => {
        counter += 1;
        return `evt-t10-${counter.toString().padStart(4, "0")}`;
      },
    });
    assert.equal(applied.kind, "transition");
    if (applied.kind !== "transition") {
      // Unreachable: the assert above narrowed the union. The console.error
      // is a debugging aid for the original failure mode that prompted this
      // assertion; keep it for forensic value but make the types line up.
      console.error("T10 rejected unexpectedly");
      return;
    }
    assert.equal(applied.transitionId, "T10");
    assert.equal(applied.fromState, "spec-awaiting-human");
    assert.equal(applied.toState, "wontfix");

    const content = readFileSync(ticketPath, "utf8");
    assert.match(content, /^Status: wontfix/m);
    assert.match(content, /\bT10\b/);
    assert.match(content, /\breject\b/);
    assert.match(content, new RegExp(SPEC_VERSION));
    assert.match(content, new RegExp(AC_VERSION));
    assert.match(content, /op-gh-t10-fixture/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});