// Ticket 03: the skill registry (spec ID #22-23). `defineSkill` creates +
// registers a `Skill<I,O>`; `loadSkill(name)` reads the single registry table
// back. The six runtime skills are registered data-only (schema contracts,
// stub execute bodies) until their LangGraph subgraph migrations wire real
// bodies (tickets 04-10). Importing this module registers the runtime skills
// as a side effect, so the tests use unique non-runtime names for their own
// crafts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

import {
  defineSkill,
  loadSkill,
  SkillAlreadyRegisteredError,
  SkillNotFoundError,
} from "../../../lib/engine/seams/skill-registry.ts";

test("skill registry: defineSkill + loadSkill round-trip a stub skill that returns its input verbatim", async () => {
  const echo = defineSkill({
    name: "echo",
    inputSchema: z.object({ value: z.string() }),
    outputSchema: z.object({ value: z.string() }),
    execute: async (input) => input,
  });

  // loadSkill returns the exact same instance (single registry table).
  assert.equal(loadSkill("echo"), echo);
  assert.equal(echo.name, "echo");

  const input = { value: "round-trip" };
  const output = await echo.execute(input, { workspace: {} });
  assert.deepEqual(output, input);

  // The loaded skill's schemas still validate the same shapes.
  const echoed = z
    .object({ value: z.string() })
    .parse(echo.outputSchema.parse(echo.inputSchema.parse(input)));
  assert.deepEqual(echoed, input);
});

test("skill registry: loadSkill rejects an unknown name", () => {
  assert.throws(() => loadSkill("does-not-exist"), SkillNotFoundError);
});

test("skill registry: defineSkill refuses to register a name twice", () => {
  const name = "dup-guard";
  defineSkill({
    name,
    inputSchema: z.object({}),
    outputSchema: z.object({}),
    execute: async () => ({}),
  });
  assert.throws(
    () =>
      defineSkill({
        name,
        inputSchema: z.object({}),
        outputSchema: z.object({}),
        execute: async () => ({}),
      }),
    SkillAlreadyRegisteredError,
  );
});

test("skill registry: all six runtime skills are registered by name", () => {
  for (const name of ["triage", "refine", "implement", "review", "verify", "merge"]) {
    assert.equal(loadSkill(name).name, name);
  }
});

test("skill registry: a runtime skill's schemas round-trip its typed contract", () => {
  const triage = loadSkill("triage");
  const input = triage.inputSchema.parse({
    ticket_id: "t-1",
    request: "Route intake through the triage subgraph",
  });
  assert.deepEqual(input, {
    ticket_id: "t-1",
    request: "Route intake through the triage subgraph",
  });

  const parsed = triage.outputSchema.safeParse({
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
  });
  assert.equal(parsed.success, true);
});

test("skill registry: runtime skill execute bodies are stubs until the subgraph migrations", async () => {
  await assert.rejects(
    loadSkill("implement").execute(
      { ticket_id: "t-1", spec_path: ".scratch/x/spec.md" },
      { workspace: {} },
    ),
    /not wired yet/,
  );
});