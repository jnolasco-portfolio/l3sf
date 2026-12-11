// Ticket 03: the refine runtime skill's typed contract. The markdown SKILL.md
// stays the human-readable view; these Zod schemas are what the refine
// LangGraph subgraph (ticket 05) binds.
import { test } from "node:test";
import assert from "node:assert/strict";

import { RefineInputSchema, RefineOutputSchema, RoleTooling } from "../../../skills/l3sf-refine/schemas.ts";
import { TOOL_NAMES } from "../../../lib/engine/seams/tools.ts";

const validInput = { ticket_id: "t-1", feature: "planner" };

test("refine contract: input schema accepts a valid ticket feature", () => {
  assert.equal(RefineInputSchema.safeParse(validInput).success, true);
});

test("refine contract: input schema rejects a missing feature", () => {
  assert.equal(
    RefineInputSchema.safeParse({ ticket_id: "t-1" }).success,
    false,
  );
});

const validOutput = {
  spec_path: ".scratch/planner/spec.md",
  spec_version: "1.0.0",
  acceptance_criteria_version: "1.0.0",
  elements: [],
};

test("refine contract: output schema validates a refine analysis", () => {
  assert.equal(RefineOutputSchema.safeParse(validOutput).success, true);
});

test("refine contract: output schema rejects unknown spec elements", () => {
  const invalid = { ...validOutput, elements: ["not-a-spec-element"] };
  assert.equal(RefineOutputSchema.safeParse(invalid).success, false);
});

test("refine contract: RoleTooling lists only canonical tool names", () => {
  assert.deepEqual(RoleTooling.tools, [
    "read_file",
    "search_files",
    "search_content",
    "apply_patch",
    "write_file",
    "skill_run",
    "write_todo",
  ]);
  assert.ok(RoleTooling.tools.every((name) => TOOL_NAMES.includes(name)));
});