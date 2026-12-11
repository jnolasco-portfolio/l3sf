// Ticket 03: the triage runtime skill's typed contract. The markdown SKILL.md
// stays the human-readable view; these Zod schemas are what the triage
// LangGraph subgraph (ticket 04) binds.
import { test } from "node:test";
import assert from "node:assert/strict";

import { RoleTooling, TriageInputSchema, TriageOutputSchema } from "../../../skills/l3sf-triage/schemas.ts";
import { TOOL_NAMES } from "../../../lib/engine/seams/tools.ts";

const validInput = { ticket_id: "t-1", request: "Route intake through the triage subgraph" };

test("triage contract: input schema accepts a valid ticket request", () => {
  assert.equal(TriageInputSchema.safeParse(validInput).success, true);
});

test("triage contract: input schema rejects an empty ticket_id", () => {
  assert.equal(
    TriageInputSchema.safeParse({ ticket_id: "", request: "x" }).success,
    false,
  );
});

const validOutput = {
  classification: {
    work_type: "feature",
    urgency: "medium",
    impact: "medium",
    dependencies: [],
    risks: [],
  },
  duplicate_analysis: {
    is_duplicate: false,
    candidate_ticket_ids: [],
    similarity_reason: "no candidate found",
    recommended_action: "continue_investigation",
  },
  body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
};

test("triage contract: output schema validates a triage analysis", () => {
  assert.equal(TriageOutputSchema.safeParse(validOutput).success, true);
});

test("triage contract: output schema rejects an unknown work_type", () => {
  const invalid = {
    ...validOutput,
    classification: { ...validOutput.classification, work_type: "bogus" },
  };
  assert.equal(TriageOutputSchema.safeParse(invalid).success, false);
});

test("triage contract: RoleTooling lists only canonical tool names", () => {
  assert.deepEqual(
    RoleTooling.tools,
    ["read_file", "search_files", "search_content", "write_todo"],
  );
  assert.ok(RoleTooling.tools.every((name) => TOOL_NAMES.includes(name)));
});