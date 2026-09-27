// Ticket 01 seam tests: `readPrReviewState`. The GitHub tracker seam is the
// only place that talks to the `gh` CLI — the dispatch entry point invokes it
// once a ticket is at `spec-awaiting-human` and the tracker kind is `github`,
// and the typed result drives the spec-gate transitions in tickets 02/03/04.
//
// Tests use a `shellOut` cassette (mirroring `intake-fetch.test.ts`) so the
// `gh` CLI is never spawned — every fixture is a literal JSON payload that
// the seam parses deterministically.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  readPrReviewState,
  type GhPrReviewView,
  type PrReviewRefusal,
  type PrReviewState,
} from "../../../lib/engine/seams/repository-gh.ts";

/** Build a `shellOut` stub that replays a single JSON cassette. */
function cassette(stdout: string) {
  return async (cmd: string) => {
    assert.match(cmd, /^gh pr view /);
    return { stdout };
  };
}

/** Build a `shellOut` stub that captures the command for assertion. */
function captureAndReply(stdout: string) {
  let captured: string | undefined;
  const fn = async (cmd: string) => {
    captured = cmd;
    return { stdout };
  };
  return { fn, getCaptured: () => captured };
}

test("repository-gh: approved — latest review APPROVED, mergeable MERGEABLE, mergedAt non-null", async () => {
  const cassetteJson: GhPrReviewView = {
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    state: "MERGED",
    mergedAt: "2026-09-27T10:00:00Z",
    reviews: [
      {
        state: "APPROVED",
        submittedAt: "2026-09-26T18:00:00Z",
      },
      {
        state: "COMMENTED",
        submittedAt: "2026-09-26T17:00:00Z",
      },
    ],
  };
  const result = await readPrReviewState(
    42,
    "owner/repo",
    { shellOut: cassette(JSON.stringify(cassetteJson)) },
  );
  assert.equal(result, "approved");
});

test("repository-gh: changes_requested — latest non-dismissed review CHANGES_REQUESTED", async () => {
  const cassetteJson: GhPrReviewView = {
    mergeable: "MERGEABLE",
    mergeStateStatus: "DIRTY",
    state: "OPEN",
    mergedAt: null,
    reviews: [
      {
        state: "DISMISSED",
        submittedAt: "2026-09-26T15:00:00Z",
      },
      {
        state: "CHANGES_REQUESTED",
        submittedAt: "2026-09-26T18:00:00Z",
      },
    ],
  };
  const result = await readPrReviewState(
    42,
    "owner/repo",
    { shellOut: cassette(JSON.stringify(cassetteJson)) },
  );
  assert.equal(result, "changes_requested");
});

test("repository-gh: closed_without_merge — state CLOSED, mergedAt null", async () => {
  const cassetteJson: GhPrReviewView = {
    mergeable: "UNKNOWN",
    mergeStateStatus: "",
    state: "CLOSED",
    mergedAt: null,
    reviews: [],
  };
  const result = await readPrReviewState(
    42,
    "owner/repo",
    { shellOut: cassette(JSON.stringify(cassetteJson)) },
  );
  assert.equal(result, "closed_without_merge");
});

test("repository-gh: pending — no decisive review yet (only COMMENTED / PENDING)", async () => {
  const cassetteJson: GhPrReviewView = {
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    state: "OPEN",
    mergedAt: null,
    reviews: [
      {
        state: "COMMENTED",
        submittedAt: "2026-09-26T17:00:00Z",
      },
    ],
  };
  const result = await readPrReviewState(
    42,
    "owner/repo",
    { shellOut: cassette(JSON.stringify(cassetteJson)) },
  );
  assert.equal(result, "pending");
});

test("repository-gh: pending — empty review list (no reviewer has acted yet)", async () => {
  const cassetteJson: GhPrReviewView = {
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    state: "OPEN",
    mergedAt: null,
    reviews: [],
  };
  const result = await readPrReviewState(
    42,
    "owner/repo",
    { shellOut: cassette(JSON.stringify(cassetteJson)) },
  );
  assert.equal(result, "pending");
});

test("repository-gh: parse failure surfaces as a typed refusal, not a throw", async () => {
  const result = await readPrReviewState(
    42,
    "owner/repo",
    { shellOut: cassette("not-json-at-all{{{") },
  );
  assert.ok(
    isPrReviewRefusal(result),
    `expected a typed refusal, got ${JSON.stringify(result)}`,
  );
  assert.equal(result.kind, "parse_failure");
  assert.equal(result.issueNumber, 42);
  assert.match(result.reason, /invalid JSON/i);
});

test("repository-gh: parse failure surfaces a typed refusal when gh returns an unexpected shape", async () => {
  const result = await readPrReviewState(
    42,
    "owner/repo",
    {
      shellOut: cassette(
        JSON.stringify({ mergeable: "MERGEABLE", state: "OPEN" }),
      ),
    },
  );
  assert.ok(isPrReviewRefusal(result));
  assert.equal(result.kind, "parse_failure");
});

test("repository-gh: gh pr view command shape — repo + issue number passed through", async () => {
  const { fn, getCaptured } = captureAndReply(
    JSON.stringify({
      mergeable: "MERGEABLE",
      mergeStateStatus: "CLEAN",
      state: "OPEN",
      mergedAt: null,
      reviews: [],
    }),
  );
  await readPrReviewState(99, "acme/widgets", { shellOut: fn });
  const cmd = getCaptured();
  assert.match(cmd ?? "", /^gh pr view /);
  assert.match(cmd ?? "", /--repo acme\/widgets/);
  assert.match(cmd ?? "", /\b99\b/);
  assert.match(cmd ?? "", /--json mergeable,mergeStateStatus,reviews,state,mergedAt/);
});

/** Type guard — the seam returns either a `PrReviewState` string or a typed refusal. */
function isPrReviewRefusal(
  value: PrReviewState | PrReviewRefusal,
): value is PrReviewRefusal {
  return typeof value === "object" && value !== null && "kind" in value;
}