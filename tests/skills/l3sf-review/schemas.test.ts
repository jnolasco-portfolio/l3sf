// Ticket 03: the review runtime skill's typed contract. The markdown SKILL.md
// stays the human-readable view; these Zod schemas are what the review
// LangGraph subgraph (ticket 07) binds.
import { test } from "node:test";
import assert from "node:assert/strict";

import { ReviewInputSchema, ReviewOutputSchema, RoleTooling } from "../../../skills/l3sf-review/schemas.ts";
import { TOOL_NAMES } from "../../../lib/engine/seams/tools.ts";

const validInput = {
  ticket_id: "t-1",
  commit_sha: "abc1234",
};

test("review contract: input schema accepts a valid ticket commit", () => {
  assert.equal(ReviewInputSchema.safeParse(validInput).success, true);
});

test("review contract: input schema rejects an empty commit_sha", () => {
  assert.equal(
    ReviewInputSchema.safeParse({ ticket_id: "t-1", commit_sha: "" }).success,
    false,
  );
});

const validOutput = {
  result: "approved",
  reviewed_commit_sha: "abc1234",
  findings: [],
  reason: "implementation matches the approved spec and ticket acceptance criteria",
};

test("review contract: output schema validates a review analysis", () => {
  assert.equal(ReviewOutputSchema.safeParse(validOutput).success, true);
});

test("review contract: output schema rejects a non-SHA reviewed_commit_sha", () => {
  const invalid = {
    ...validOutput,
    reviewed_commit_sha: "not-a-sha",
    result: "changes_requested",
  };
  assert.equal(ReviewOutputSchema.safeParse(invalid).success, false);
});

test("review contract: RoleTooling lists only canonical tool names", () => {
  assert.deepEqual(RoleTooling.tools, [
    "read_file",
    "search_files",
    "search_content",
    "inspect_git_diff",
    "write_todo",
    "context7_query",
  ]);
  assert.ok(RoleTooling.tools.every((name) => TOOL_NAMES.includes(name)));
});