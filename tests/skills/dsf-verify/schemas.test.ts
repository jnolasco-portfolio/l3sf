// Ticket 03: the verify runtime skill's typed contract. The markdown SKILL.md
// stays the human-readable view; these Zod schemas are what the verify
// LangGraph subgraph (ticket 08) binds.
import { test } from "node:test";
import assert from "node:assert/strict";

import { RoleTooling, VerifyInputSchema, VerifyOutputSchema } from "../../../skills/dsf-verify/schemas.ts";
import { TOOL_NAMES } from "../../../lib/engine/seams/tools.ts";

const validInput = {
  ticket_id: "t-1",
  commit_sha: "abc1234",
};

test("verify contract: input schema accepts a valid ticket commit", () => {
  assert.equal(VerifyInputSchema.safeParse(validInput).success, true);
});

test("verify contract: input schema rejects a missing ticket_id", () => {
  assert.equal(
    VerifyInputSchema.safeParse({ commit_sha: "abc1234" }).success,
    false,
  );
});

const validOutput = {
  commit_sha: "abc1234",
  acceptance_criteria_results: [],
  commands_run: [],
  environment: {
    operating_system: "linux",
    runtime_versions: {},
    dependency_lock_hash: null,
  },
  result: "passed",
};

test("verify contract: output schema validates a verification analysis", () => {
  assert.equal(VerifyOutputSchema.safeParse(validOutput).success, true);
});

test("verify contract: output schema rejects a missing environment", () => {
  const invalid = { ...validOutput };
  delete (invalid as { environment?: unknown }).environment;
  assert.equal(VerifyOutputSchema.safeParse(invalid).success, false);
});

test("verify contract: RoleTooling lists only canonical tool names", () => {
  assert.deepEqual(RoleTooling.tools, [
    "read_file",
    "search_files",
    "search_content",
    "run_tests",
    "run_typecheck",
    "read_artifact",
    "write_todo",
  ]);
  assert.ok(RoleTooling.tools.every((name) => TOOL_NAMES.includes(name)));
});