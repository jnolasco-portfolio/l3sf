// Unit tests for the eval-model local schemas: defaults, enum guards, and a
// full EvalOutput round-trip.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  EvalInputSchema,
  EvalOutputSchema,
  RoleNameSchema,
} from "../../../skills/eval-model/schemas.ts";

test("EvalInputSchema defaults scope to triage+implement and the plan thresholds", () => {
  const parsed = EvalInputSchema.parse({ model: "openai/x", baseUrl: "http://x/v1" });
  assert.deepEqual(parsed.roles, ["triage", "implement"]);
  assert.equal(parsed.maxPhase1LatencyMs, 30000);
  assert.equal(parsed.minReadFileRate, 0.8);
  assert.equal(parsed.maxDStallRepeats, 2);
  assert.equal(parsed.format, "text");
  assert.equal(parsed.apiKey, "");
  assert.equal(parsed.ci, false);
  assert.equal(parsed.concurrent, false);
  assert.equal(parsed.verbose, false);
});

test("EvalInputSchema requires a model and base URL", () => {
  assert.equal(EvalInputSchema.safeParse({ model: "", baseUrl: "http://x" }).success, false);
  assert.equal(EvalInputSchema.safeParse({ model: "m", baseUrl: "" }).success, false);
});

test("EvalInputSchema rejects an unknown role", () => {
  const result = EvalInputSchema.safeParse({
    model: "m",
    baseUrl: "b",
    roles: ["triage", "planner"],
  });
  assert.equal(result.success, false);
});

test("RoleNameSchema admits exactly the five LLM-bound roles", () => {
  for (const role of ["triage", "refine", "implement", "review", "verify"]) {
    assert.equal(RoleNameSchema.safeParse(role).success, true);
  }
  for (const role of ["merge", "ci", "research", "planner"]) {
    assert.equal(RoleNameSchema.safeParse(role).success, false);
  }
});

test("EvalOutputSchema round-trips a full report", () => {
  const output = {
    model: "openai/test",
    baseUrl: "http://x/v1",
    globalVerdict: "conditional" as const,
    perRole: [
      {
        role: "triage" as const,
        verdict: "pass" as const,
        probes: [{ id: "R_chat", status: "pass" as const }],
        phase1LatencyMs: { samples: 3, meanMs: 10, minMs: 5, maxMs: 20 },
        notes: [],
      },
    ],
    prerequisites: {
      promptCache: true,
      sizeFit: "over" as const,
      modelSizeBytes: 100,
      vramBytes: 50,
      concurrent: "skipped" as const,
      server5xxRate: 0.1,
      totalRequests: 10,
    },
    summary: "1 pass, 0 conditional, 0 fail (of 1 role(s) evaluated)",
    recommendations: ["do the thing"],
  };
  const parsed = EvalOutputSchema.parse(output);
  assert.equal(parsed.globalVerdict, "conditional");
  assert.equal(parsed.perRole[0]!.role, "triage");
  assert.equal(parsed.prerequisites.sizeFit, "over");
});
