// Tests for the eval-model role metadata: the table must import every role
// contract from L3SF's own source, so a probe can never drift from production.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import {
  ROLE_META,
  DEFAULT_TICKET_BODY,
  buildProbePrompt,
  l3sfHomeRoot,
  probeTicketPath,
  readRolePrompt,
  toWireModel,
} from "../../../skills/eval-model/roles.ts";
import { ROLE_NAMES } from "../../../skills/eval-model/schemas.ts";
import { TOOL_CATALOG, TOOL_NAMES } from "../../../lib/engine/seams/tools.ts";

test("ROLE_META covers exactly the five LLM-bound roles", () => {
  assert.deepEqual(Object.keys(ROLE_META).sort(), [...ROLE_NAMES].sort());
  for (const role of ROLE_NAMES) {
    assert.equal(ROLE_META[role].role, role);
  }
});

test("every role's tool surface is a subset of the canonical catalog", () => {
  const catalog = new Set<string>(TOOL_NAMES);
  for (const role of ROLE_NAMES) {
    const tools = ROLE_META[role].tools;
    assert.ok(tools.length > 0, `${role} declares no tools`);
    for (const tool of tools) {
      assert.ok(catalog.has(tool), `${role} declares '${tool}', absent from TOOL_CATALOG`);
      assert.ok(TOOL_CATALOG[tool] !== undefined, `${role}/${tool} missing a catalog entry`);
    }
  }
});

test("every role's prompt file exists and reads with frontmatter intact", () => {
  const root = l3sfHomeRoot();
  for (const role of ROLE_NAMES) {
    const file = resolve(root, "lib", "engine", "langgraph", "prompts", ROLE_META[role].promptFile);
    assert.ok(existsSync(file), `${role} prompt missing: ${file}`);
    const prompt = readRolePrompt(role);
    assert.ok(prompt.startsWith("---"), `${role} prompt should start with YAML frontmatter`);
    assert.ok(prompt.length > 500, `${role} prompt unexpectedly short`);
  }
});

test("only triage declares a verbatim-quote slot", () => {
  assert.equal(ROLE_META.triage.quoteSlot, "triage_analysis.body_quote");
  for (const role of ["refine", "implement", "review", "verify"] as const) {
    assert.equal(ROLE_META[role].quoteSlot, null);
  }
});

test("every role's forced tool is read_file (the shared precondition)", () => {
  for (const role of ROLE_NAMES) {
    assert.equal(ROLE_META[role].forcedTool, "read_file");
  }
});

test("buildProbePrompt embeds the ticket path and role-specific instructions", () => {
  const path = probeTicketPath(undefined);
  const triage = buildProbePrompt("triage", path);
  assert.ok(triage.includes(path));
  assert.ok(triage.includes("body_quote"));
  assert.ok(triage.includes("read_file"));

  const implement = buildProbePrompt("implement", path);
  assert.ok(implement.includes(path));
  assert.ok(implement.includes('kind: "implement"'));
});

test("probeTicketPath defaults to a stable placeholder and honors an override", () => {
  assert.equal(probeTicketPath(undefined), "/eval/sample-ticket.md");
  assert.equal(probeTicketPath("/tmp/t.md"), "/tmp/t.md");
});

test("DEFAULT_TICKET_BODY is long enough for the 16-char quote minimum", () => {
  assert.ok(DEFAULT_TICKET_BODY.length >= 16);
  assert.ok(DEFAULT_TICKET_BODY.includes("greeting"));
});

test("toWireModel strips the provider prefix, matching lib/ai/provider.ts", () => {
  // The prefix selects the adapter; the wire model is everything after the
  // first slash, so provider ids containing slashes survive.
  assert.deepEqual(toWireModel("openai/Gemma-4-12B-it-GGUF"), {
    provider: "openai",
    model: "Gemma-4-12B-it-GGUF",
  });
  assert.deepEqual(toWireModel("openai/google/gemma-2-2b"), {
    provider: "openai",
    model: "google/gemma-2-2b",
  });
  assert.deepEqual(toWireModel("anthropic/claude-sonnet-4-5"), {
    provider: "anthropic",
    model: "claude-sonnet-4-5",
  });
  // A bare id resolves to the default provider with the id unchanged.
  assert.deepEqual(toWireModel("Gemma-4-12B-it-GGUF"), {
    provider: "openai",
    model: "Gemma-4-12B-it-GGUF",
  });
});
