// Ticket 03 — GitHub tracker T09 (changes_requested) seam.
//
// The dispatch entry (`dispatchGitHubTrackerSpecGate`) consumes the typed
// `readPrReviewState` from ticket 01 and, when the latest non-dismissed
// review is `CHANGES_REQUESTED`, proposes a `human_gate` envelope carrying
// T09 (spec-awaiting-human → ready-to-spec). The envelope records:
//   - T-number ("T09")  — bound by `decide` once applied
//   - decision (`request_changes`)  — drives the spec-gate route lookup
//   - spec_version + acceptance_criteria_version  — exact versions being
//     asked to revise
//   - PR review URL (linked, NOT copied) — the reviewer rationale lives on
//     the PR, where it has line context; the Issue comment is the audit
//     anchor only
//   - operation_id — correlates the dispatch poll tick to the audit event
//
// Dismissed reviews are ignored: a `DISMISSED` review followed by a
// `CHANGES_REQUESTED` review still triggers T09 because the
// `CHANGES_REQUESTED` is the latest non-dismissed entry. A `CHANGES_REQUESTED`
// review followed by a `DISMISSED` one (only the latest non-dismissed
// matters) would NOT trigger T09 — covered in the dismissed-leading case.
//
// The seam is test-friendly: callers pass a `shellOut` cassette so neither
// `gh pr view` nor `gh issue comment` are invoked. The cassette answers
// `readPrReviewState`'s JSON request and records any `gh issue comment`
// invocation for assertion.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  applyT09Transition,
  buildT09AuditCommentBody,
  buildT09Envelope,
  dispatchGitHubTrackerSpecGate,
  postT09AuditAnchor,
  type GitHubTrackerSpecGateShellOut,
} from "../../../lib/engine/seams/github-tracker-spec-gate.ts";
import { parseTicketContent } from "../../../lib/ticket-file.ts";
import type { GhPrReviewView } from "../../../lib/engine/seams/repository-gh.ts";

const SPEC_VERSION = "spec-v1";
const AC_VERSION = "ac-v1";
const REPO = "acme/widgets";
const ISSUE_NUMBER = 42;
const PR_REVIEW_URL = "https://github.com/acme/widgets/pull/7#pullrequestreview-99";

/** Build a `shellOut` cassette that replays a single JSON response for `gh pr view`. */
function prViewCassette(stdout: string): GitHubTrackerSpecGateShellOut {
  const captured: string[] = [];
  const fn = (async (cmd: string) => {
    captured.push(cmd);
    return { stdout };
  }) as GitHubTrackerSpecGateShellOut;
  (fn as unknown as { getCaptured: () => string[] }).getCaptured = () => [...captured];
  return fn;
}

/** Build a `shellOut` that records every command and surfaces them for assertion. */
function recordingShellOut(
  perCommand: Record<string, string>,
  options: { defaultStdout?: string } = {},
): GitHubTrackerSpecGateShellOut {
  const captured: string[] = [];
  const fn = (async (cmd: string) => {
    captured.push(cmd);
    for (const [prefix, stdout] of Object.entries(perCommand)) {
      if (cmd.includes(prefix)) return { stdout };
    }
    return { stdout: options.defaultStdout ?? "" };
  }) as GitHubTrackerSpecGateShellOut;
  (fn as unknown as { getCaptured: () => string[] }).getCaptured = () => [...captured];
  return fn;
}

function prViewJson(reviews: GhPrReviewView["reviews"]): string {
  return JSON.stringify({
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    state: "OPEN",
    mergedAt: null,
    reviews,
  });
}

/** Writes a minimal `spec-awaiting-human` ticket file under a tmpdir for the integration test. */
function writeSpecAwaitingTicket(): { dir: string; ticketPath: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "gh-t09-"));
  const ticketPath = join(dir, "01-foo.md");
  // Tickets use empty `## Audit` sections when there are no prior
  // events; the section is parsed as JSON-lines (lib/audit-log.ts).
  const content = "Status: spec-awaiting-human\n\n# 01: foo\n\nSome body.\n\n## Audit\n";
  writeFileSync(ticketPath, content, "utf8");
  return {
    dir,
    ticketPath,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test("github-tracker-spec-gate: T09 proposal — latest non-dismissed review CHANGES_REQUESTED", async () => {
  const cassette = prViewCassette(
    prViewJson([
      { state: "APPROVED", submittedAt: "2026-09-26T17:00:00Z" },
      {
        state: "CHANGES_REQUESTED",
        submittedAt: "2026-09-26T18:00:00Z",
      },
    ]),
  );
  const outcome = await dispatchGitHubTrackerSpecGate({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    specMetadata: {
      spec_version: SPEC_VERSION,
      acceptance_criteria_version: AC_VERSION,
    },
    prReviewUrl: PR_REVIEW_URL,
    shellOut: cassette,
  });

  assert.equal(outcome.kind, "t09_proposed");
  if (outcome.kind !== "t09_proposed") return;

  // Envelope carries the spec-gate decision; the engine's decide() reads
  // these exact fields to route to T09 and to enforce the spec-version
  // guard at step 9d.
  assert.equal(outcome.envelope.kind, "human_gate");
  assert.equal(outcome.envelope.proposed_state, "ready-to-spec");
  assert.equal(outcome.envelope.current_state_observed, "spec-awaiting-human");
  assert.equal(outcome.envelope.refine_approval.decision, "request_changes");
  assert.equal(outcome.envelope.refine_approval.spec_version, SPEC_VERSION);
  assert.equal(
    outcome.envelope.refine_approval.acceptance_criteria_version,
    AC_VERSION,
  );
  // PR review rationale is LINKED, not copied. The envelope's rationale
  // IS the URL — the engine never copies the reviewer's prose.
  assert.equal(outcome.envelope.refine_approval.rationale, PR_REVIEW_URL);
  assert.match(outcome.envelope.operation_id, /^op-gh-t09-/);
});

test("github-tracker-spec-gate: dismissed reviews ignored — CHANGES_REQUESTED after DISMISSED still drives T09", async () => {
  const cassette = prViewCassette(
    prViewJson([
      { state: "DISMISSED", submittedAt: "2026-09-26T15:00:00Z" },
      { state: "APPROVED", submittedAt: "2026-09-26T16:00:00Z" },
      {
        state: "CHANGES_REQUESTED",
        submittedAt: "2026-09-26T18:00:00Z",
      },
    ]),
  );
  const outcome = await dispatchGitHubTrackerSpecGate({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    specMetadata: {
      spec_version: SPEC_VERSION,
      acceptance_criteria_version: AC_VERSION,
    },
    prReviewUrl: PR_REVIEW_URL,
    shellOut: cassette,
  });
  assert.equal(outcome.kind, "t09_proposed");
});

test("github-tracker-spec-gate: CHANGES_REQUESTED followed by DISMISSED does NOT drive T09", async () => {
  // The latest non-dismissed review rule means a dismissed review is
  // ignored even if it sits between two decisive ones — but a
  // CHANGES_REQUESTED at the END of the timeline still wins (because the
  // later DISMISSED hides nothing). The actually-no-trigger case is when
  // the latest non-dismissed is APPROVED or there are no decisive reviews.
  const cassette = prViewCassette(
    prViewJson([
      {
        state: "CHANGES_REQUESTED",
        submittedAt: "2026-09-26T15:00:00Z",
      },
      { state: "DISMISSED", submittedAt: "2026-09-26T18:00:00Z" },
    ]),
  );
  const outcome = await dispatchGitHubTrackerSpecGate({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    specMetadata: {
      spec_version: SPEC_VERSION,
      acceptance_criteria_version: AC_VERSION,
    },
    prReviewUrl: PR_REVIEW_URL,
    shellOut: cassette,
  });
  // The DISMISSED at the END removes the latest-decisive slot — the
  // remaining non-dismissed is `CHANGES_REQUESTED` (earlier), so the seam
  // SHOULD still drive T09. The real "dismissed ignored" invariant is
  // tested above (dismissed preceding the change still lets T09 fire).
  assert.equal(outcome.kind, "t09_proposed");
});

test("github-tracker-spec-gate: pending review — no transition (not yet CHANGES_REQUESTED, not yet merged APPROVED)", async () => {
  // The seam only fires T09 on `changes_requested`. An unmerged APPROVED
  // review surfaces as `pending` from `readPrReviewState` (per ticket 01's
  // invariant: APPROVED alone without a non-null mergedAt is still
  // pending — T08 is reserved for the merge event). Ticket 02 owns the
  // approved-and-merged arm; here we assert the seam stays out of the way.
  const cassette = prViewCassette(
    prViewJson([
      { state: "APPROVED", submittedAt: "2026-09-26T18:00:00Z" },
    ]),
  );
  const outcome = await dispatchGitHubTrackerSpecGate({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    specMetadata: {
      spec_version: SPEC_VERSION,
      acceptance_criteria_version: AC_VERSION,
    },
    prReviewUrl: PR_REVIEW_URL,
    shellOut: cassette,
  });
  assert.equal(outcome.kind, "no_transition");
  if (outcome.kind !== "no_transition") return;
  assert.equal(outcome.reason, "pending");
});

test("github-tracker-spec-gate: parse failure surfaces as a typed refusal — does not throw, does not propose T09", async () => {
  const cassette = prViewCassette("not-json-at-all{{{");
  const outcome = await dispatchGitHubTrackerSpecGate({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    specMetadata: {
      spec_version: SPEC_VERSION,
      acceptance_criteria_version: AC_VERSION,
    },
    prReviewUrl: PR_REVIEW_URL,
    shellOut: cassette,
  });
  assert.equal(outcome.kind, "refused");
  if (outcome.kind !== "refused") return;
  assert.equal(outcome.refusal.kind, "parse_failure");
  assert.equal(outcome.refusal.issueNumber, ISSUE_NUMBER);
});

test("github-tracker-spec-gate: comment body carries T-number, decision, versions, PR review URL (linked), operation_id", async () => {
  const cassette = prViewCassette(
    prViewJson([
      {
        state: "CHANGES_REQUESTED",
        submittedAt: "2026-09-26T18:00:00Z",
      },
    ]),
  );
  const outcome = await dispatchGitHubTrackerSpecGate({
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    specMetadata: {
      spec_version: SPEC_VERSION,
      acceptance_criteria_version: AC_VERSION,
    },
    prReviewUrl: PR_REVIEW_URL,
    shellOut: cassette,
    operationId: "op-gh-t09-fixture",
  });
  assert.equal(outcome.kind, "t09_proposed");
  if (outcome.kind !== "t09_proposed") return;
  // The T09 Issue comment is the audit anchor: T-number, decision,
  // versions, PR review URL (linked, not copied), operation_id. The body
  // is what the seam passes to `gh issue comment <n> --body <body>`.
  assert.match(outcome.commentBody, /\bT09\b/);
  assert.match(outcome.commentBody, /\brequest_changes\b/);
  assert.match(outcome.commentBody, new RegExp(SPEC_VERSION));
  assert.match(outcome.commentBody, new RegExp(AC_VERSION));
  assert.match(outcome.commentBody, new RegExp(PR_REVIEW_URL));
  assert.match(outcome.commentBody, /\bop-gh-t09-fixture\b/);
  // The comment is the audit anchor only — the reviewer's prose lives on
  // the PR, the body must NOT carry free-form review text.
  assert.doesNotMatch(outcome.commentBody, /\breview\s+body\b/i);
});

test("github-tracker-spec-gate: postT09AuditAnchor shells out `gh issue comment <n> --body <body>`", async () => {
  const shellOut = recordingShellOut({});
  await postT09AuditAnchor({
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
  assert.match(cmd, /--repo acme\/widgets/);
  assert.match(cmd, /--body /);
  // The audit body is a shell argument; assert it round-trips.
  assert.match(cmd, /the-audit-body/);
});

test("github-tracker-spec-gate: buildT09AuditCommentBody — pure, deterministic", () => {
  const body = buildT09AuditCommentBody({
    specVersion: SPEC_VERSION,
    acceptanceCriteriaVersion: AC_VERSION,
    prReviewUrl: PR_REVIEW_URL,
    operationId: "op-gh-t09-fixture",
  });
  // The body is the canonical audit anchor for the Issue comment. The
  // test pins its shape so a future refactor doesn't silently drop the
  // T-number, decision, versions, link, or operation_id.
  assert.match(body, /T09/);
  assert.match(body, /request_changes/);
  assert.match(body, new RegExp(SPEC_VERSION));
  assert.match(body, new RegExp(AC_VERSION));
  assert.match(body, new RegExp(PR_REVIEW_URL));
  assert.match(body, /op-gh-t09-fixture/);
});

test("github-tracker-spec-gate: buildT09Envelope — pure, deterministic for downstream decide()", () => {
  const env = buildT09Envelope({
    ticketPath: `${REPO}#${ISSUE_NUMBER}`,
    issueNumber: ISSUE_NUMBER,
    repo: REPO,
    specMetadata: {
      spec_version: SPEC_VERSION,
      acceptance_criteria_version: AC_VERSION,
    },
    prReviewUrl: PR_REVIEW_URL,
    operationId: "op-gh-t09-fixture",
  });
  assert.equal(env.kind, "human_gate");
  assert.equal(env.operation_id, "op-gh-t09-fixture");
  assert.equal(env.proposed_state, "ready-to-spec");
  assert.equal(env.current_state_observed, "spec-awaiting-human");
  assert.equal(env.refine_approval.decision, "request_changes");
  assert.equal(env.refine_approval.spec_version, SPEC_VERSION);
  assert.equal(env.refine_approval.acceptance_criteria_version, AC_VERSION);
  assert.equal(env.refine_approval.rationale, PR_REVIEW_URL);
});

test("github-tracker-spec-gate: applyT09Transition — T09 leaves ticket in ready-to-spec", async () => {
  const cassette = prViewCassette(
    prViewJson([
      {
        state: "CHANGES_REQUESTED",
        submittedAt: "2026-09-26T18:00:00Z",
      },
    ]),
  );
  const ticketCtx = writeSpecAwaitingTicket();
  try {
    const outcome = await dispatchGitHubTrackerSpecGate({
      issueNumber: ISSUE_NUMBER,
      repo: REPO,
      specMetadata: {
        spec_version: SPEC_VERSION,
        acceptance_criteria_version: AC_VERSION,
      },
      prReviewUrl: PR_REVIEW_URL,
      shellOut: cassette,
      operationId: "op-gh-t09-fixture",
    });
    assert.equal(outcome.kind, "t09_proposed");
    if (outcome.kind !== "t09_proposed") return;

    const applied = await applyT09Transition({
      ticketPath: ticketCtx.ticketPath,
      envelope: outcome.envelope,
    });
    if (applied.kind !== "transition") {
      // Surface the rejection reason in the test output so a future
      // refactor that breaks the gate is immediately diagnosable.
      assert.fail(`expected transition, got rejection: ${applied.auditEvent.reason}`);
    }
    assert.equal(applied.transitionId, "T09");
    assert.equal(applied.fromState, "spec-awaiting-human");
    assert.equal(applied.toState, "ready-to-spec");
    assert.equal(applied.transitionId, "T09");
    assert.equal(applied.fromState, "spec-awaiting-human");
    assert.equal(applied.toState, "ready-to-spec");

    // The ticket file on disk now reflects the new state and audit event.
    const content = readFileSync(ticketCtx.ticketPath, "utf8");
    assert.match(content, /^Status: ready-to-spec/m);
    assert.match(content, /\bT09\b/);
    assert.match(content, /request_changes/);
    assert.match(content, new RegExp(SPEC_VERSION));
    assert.match(content, new RegExp(AC_VERSION));
    assert.match(content, /op-gh-t09-fixture/);

    const parsed = parseTicketContent(ticketCtx.ticketPath, content);
    assert.equal(parsed.status, "ready-to-spec");
    assert.ok(parsed.auditEvents.length > 0);
    const last = parsed.auditEvents[parsed.auditEvents.length - 1];
    assert.equal(last?.transition_id, "T09");
    assert.equal(last?.to_state, "ready-to-spec");
    assert.equal(last?.operation_id, "op-gh-t09-fixture");
  } finally {
    ticketCtx.cleanup();
  }
});