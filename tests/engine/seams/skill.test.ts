// Ticket 01 seam tests: `Skill<I,O>`. The seam must be pure types + Zod (no
// runtime dependency on LangGraph or Vercel AI SDK) and carry the config
// schema the Engine validates per call. These tests pin the compile-time
// contract and the schema defaults.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

import {
  SkillConfigSchema,
  type Skill,
  type SkillConfig,
  type SkillContext,
} from "../../../lib/engine/seams/skill.ts";

test("skills seam: SkillConfigSchema defaults to an empty config", () => {
  const parsed = SkillConfigSchema.parse({});
  assert.deepEqual(parsed, {});
});

test("skills seam: SkillConfigSchema validates retryBudget bounds and model", () => {
  const parsed = SkillConfigSchema.parse({
    retryBudget: 2,
    model: "anthropic/claude-opus-4",
  });
  assert.equal(parsed.retryBudget, 2);
  assert.equal(parsed.model, "anthropic/claude-opus-4");
});

test("skills seam: SkillConfigSchema rejects out-of-bounds retryBudget", () => {
  assert.throws(() => SkillConfigSchema.parse({ retryBudget: 11 }), z.ZodError);
  assert.throws(() => SkillConfigSchema.parse({ retryBudget: -1 }), z.ZodError);
});

test("skills seam: SkillConfigSchema rejects unknown keys (strict)", () => {
  assert.throws(() => SkillConfigSchema.parse({ nope: true }), z.ZodError);
});

test("skills seam: a Skill instance compiles and round-trips input/output through execute", async () => {
  const inputSchema = z.object({ ticket_path: z.string() });
  const outputSchema = z.object({ verdict: z.string() });

  const skill: Skill<{ ticket_path: string }, { verdict: string }> = {
    name: "triage-skill",
    inputSchema,
    outputSchema,
    async execute(input, ctx: SkillContext) {
      // The workspace is opaque at the seam; the skill only needs the input
      // and the context bag.
      void ctx.config;
      void ctx.workspace;
      return { verdict: `ok:${input.ticket_path}` };
    },
  };

  const input = inputSchema.parse({ ticket_path: ".scratch/x/issues/01.md" });
  const ctx: SkillContext = { workspace: {}, config: SkillConfigSchema.parse({}) };
  const output = await skill.execute(input, ctx);
  const validated = outputSchema.parse(output);
  assert.equal(validated.verdict, "ok:.scratch/x/issues/01.md");
});

test("skills seam: SkillConfig type is inferred from the schema", () => {
  const config: SkillConfig = { retryBudget: 1 };
  assert.equal(config.retryBudget, 1);
});