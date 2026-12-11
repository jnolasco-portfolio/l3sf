// Ticket 03: the implement runtime skill's typed contract. The markdown
// SKILL.md stays the human-readable view; these Zod schemas are what the
// implement LangGraph subgraph (ticket 06) binds.
import { test } from "node:test";
import assert from "node:assert/strict";

import { ImplementInputSchema, ImplementOutputSchema, RoleTooling } from "../../../skills/l3sf-implement/schemas.ts";
import { TOOL_NAMES } from "../../../lib/engine/seams/tools.ts";

const validInput = {
  ticket_id: "t-1",
  spec_path: ".scratch/t-1/spec.md",
};

test("implement contract: input schema accepts a valid ticket spec", () => {
  assert.equal(ImplementInputSchema.safeParse(validInput).success, true);
});

test("implement contract: input schema rejects an empty ticket_id", () => {
  assert.equal(
    ImplementInputSchema.safeParse({ ticket_id: "", spec_path: "x" }).success,
    false,
  );
});

const validOutput = {
  commit_sha: "abc1234",
  spec_version: "1.0.0",
  acceptance_criteria_version: "1.0.0",
  files_changed: [],
  tests_added: [],
  known_limitations: [],
  scope_change: false,
  scope_change_reason: null,
};

test("implement contract: output schema validates a committed implement analysis", () => {
  assert.equal(ImplementOutputSchema.safeParse(validOutput).success, true);
});

test("implement contract: output schema rejects a scope-change inconsistency", () => {
  const invalid = {
    ...validOutput,
    commit_sha: null,
    scope_change: true,
    scope_change_reason: null,
  };
  assert.equal(ImplementOutputSchema.safeParse(invalid).success, false);
});

test("implement contract: output schema rejects a non-SHA commit_sha", () => {
  const invalid = { ...validOutput, commit_sha: "not-a-sha" };
  assert.equal(ImplementOutputSchema.safeParse(invalid).success, false);
});

test("implement contract: RoleTooling lists only canonical tool names", () => {
  assert.deepEqual(RoleTooling.tools, [
    "read_file",
    "search_files",
    "search_content",
    "apply_patch",
    "edit_file",
    "write_file",
    "append_audit",
    "run_tests",
    "run_typecheck",
    "run_command",
    "inspect_git_diff",
    "git_status",
    "create_commit",
    "write_todo",
    "context7_query",
  ]);
  assert.ok(RoleTooling.tools.every((name) => TOOL_NAMES.includes(name)));
});