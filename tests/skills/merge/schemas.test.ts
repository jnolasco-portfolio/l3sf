// Ticket 03: the merge runtime skill's typed contract. The markdown SKILL.md
// stays the human-readable view; these Zod schemas are what the merge
// LangGraph subgraph (ticket 09) binds.
import { test } from "node:test";
import assert from "node:assert/strict";

import { MergeInputSchema, MergeOutputSchema, RoleTooling } from "../../../.opencode/skills/merge/schemas.ts";
import { TOOL_NAMES } from "../../../lib/engine/seams/tools.ts";

const validInput = {
  ticket_id: "t-1",
  target_branch: "main",
};

test("merge contract: input schema accepts a valid target branch", () => {
  assert.equal(MergeInputSchema.safeParse(validInput).success, true);
});

test("merge contract: input schema rejects an empty target_branch", () => {
  assert.equal(
    MergeInputSchema.safeParse({ ticket_id: "t-1", target_branch: "" }).success,
    false,
  );
});

const validOutput = {
  result: "merged",
  source_branch: "tickets/02-planner",
  target_branch: "main",
  approved_commit_sha: "abc1234",
  merge_strategy: "merge",
  guard_checks: [],
  conflict_detected: false,
  merge_record: null,
  reason: "all merge guards passed",
};

test("merge contract: output schema validates a merge analysis", () => {
  assert.equal(MergeOutputSchema.safeParse(validOutput).success, true);
});

test("merge contract: output schema rejects a non-SHA approved_commit_sha", () => {
  const invalid = { ...validOutput, approved_commit_sha: "not-a-sha" };
  assert.equal(MergeOutputSchema.safeParse(invalid).success, false);
});

test("merge contract: RoleTooling binds no tools (deterministic subgraph)", () => {
  assert.deepEqual(RoleTooling.tools, []);
  assert.ok(RoleTooling.tools.every((name) => TOOL_NAMES.includes(name)));
});