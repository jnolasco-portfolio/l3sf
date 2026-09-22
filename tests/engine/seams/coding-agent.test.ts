// Ticket 01 seam tests: `CodingAgent`. The seam is the placeholder the Engine
// depends on for per-backend LLM carriers; only the config schema is concrete
// today (the VercelAiSdkCodingAgent lands in tickets 04-10). These tests pin
// the schema defaults/bounds and the interface's compile-time shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

import {
  CodingAgentConfigSchema,
  type CodingAgent,
  type CodingAgentOutput,
  type CodingAgentRunInput,
} from "../../../lib/engine/seams/coding-agent.ts";

test("coding-agent seam: CodingAgentConfigSchema defaults", () => {
  const parsed = CodingAgentConfigSchema.parse({});
  assert.deepEqual(parsed, {});
});

test("coding-agent seam: CodingAgentConfigSchema validates model + bounded knobs", () => {
  const parsed = CodingAgentConfigSchema.parse({
    model: "anthropic/claude-sonnet-4",
    retryBudget: 3,
    maxToolLoopTurns: 10,
  });
  assert.equal(parsed.model, "anthropic/claude-sonnet-4");
  assert.equal(parsed.retryBudget, 3);
  assert.equal(parsed.maxToolLoopTurns, 10);
});

test("coding-agent seam: CodingAgentConfigSchema rejects out-of-bounds tool-loop turns", () => {
  assert.throws(() => CodingAgentConfigSchema.parse({ maxToolLoopTurns: 0 }), z.ZodError);
  assert.throws(() => CodingAgentConfigSchema.parse({ maxToolLoopTurns: 101 }), z.ZodError);
});

test("coding-agent seam: CodingAgentConfigSchema rejects unknown keys (strict)", () => {
  assert.throws(() => CodingAgentConfigSchema.parse({ apiKey: "x" }), z.ZodError);
});

test("coding-agent seam: a CodingAgent implementation compiles and runs", async () => {
  const agent: CodingAgent = {
    name: "stub-agent",
    async run(input: CodingAgentRunInput): Promise<CodingAgentOutput> {
      void input.workspace;
      return { role: input.role, envelope_kind: "triage", ok: true };
    },
  };
  const output = await agent.run({
    role: "triage",
    prompt: "# ROLE\n\nwork",
    workspace: {},
    config: CodingAgentConfigSchema.parse({}),
  });
  assert.equal(output["ok"], true);
  // Output is intentionally opaque: the envelope shape is refined by the
  // per-role subgraph types in later tickets.
  assert.equal(output["envelope_kind"], "triage");
});