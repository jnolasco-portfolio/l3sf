// Ticket 02: `lib/ai/provider.ts` — model resolution. No network: the
// anthropic provider is constructed (side-effect free) and only its
// `provider`/`modelId`/`doGenerate` surface is asserted. The resolution
// precedence (DSF_MODEL env > dsf.config.json per-role > top-level > per-role
// default) is pinned here; subgraph wiring is covered by the planner and
// provider tests elsewhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DEFAULT_MODEL_ID,
  getModel,
  parseModelId,
  resolveModelId,
} from "../../lib/ai/provider.ts";
import { AiError, isAiError } from "../../lib/ai/errors.ts";

// Snapshot the ambient DSF_MODEL so tests never depend on the shell env.
const ambientDsfModel = process.env.DSF_MODEL;

function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), "dsf-provider-test-"));
}

// A scratch dir that provably contains no dsf.config.json at or above it
// (walk-up hits the tmpdir root, not the repo).
function makeConfigDir(config: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), "dsf-provider-config-"));
  writeFileSync(join(dir, "dsf.config.json"), JSON.stringify(config), "utf8");
  return dir;
}

test.afterEach(() => {
  if (ambientDsfModel === undefined) {
    delete process.env.DSF_MODEL;
  } else {
    process.env.DSF_MODEL = ambientDsfModel;
  }
});

test("getModel: returns a configured LanguageModel", () => {
  const model = getModel();
  assert.equal(typeof model.doGenerate, "function");
  assert.equal(model.provider, "anthropic.messages");
  assert.equal(model.modelId, "claude-sonnet-4-5");
});

test("getModel: DSF_MODEL env wins and names provider + modelId", () => {
  process.env.DSF_MODEL = "anthropic/claude-opus-4-5";
  const model = getModel();
  assert.equal(model.provider, "anthropic.messages");
  assert.equal(model.modelId, "claude-opus-4-5");
});

test("getModel: a bare DSF_MODEL id (no provider slash) resolves on the default provider", () => {
  process.env.DSF_MODEL = "claude-sonnet-4-5";
  const model = getModel();
  assert.equal(model.provider, "anthropic.messages");
  assert.equal(model.modelId, "claude-sonnet-4-5");
});

test("getModel: per-role dsf.config.json model beats the default", () => {
  const dir = makeConfigDir({ model: { planner: "anthropic/claude-haiku-4-5" } });
  try {
    const model = getModel("planner", dir);
    assert.equal(model.provider, "anthropic.messages");
    assert.equal(model.modelId, "claude-haiku-4-5");
    // A different role falls through to the shared default.
    assert.equal(getModel("triage", dir).modelId, "claude-sonnet-4-5");
  } finally {
    cleanup(dir);
  }
});

test("getModel: top-level dsf.config.json model string is used when no per-role key", () => {
  const dir = makeConfigDir({ model: "anthropic/claude-opus-4-5" });
  try {
    assert.equal(getModel("triage", dir).modelId, "claude-opus-4-5");
    assert.equal(getModel(undefined, dir).modelId, "claude-opus-4-5");
  } finally {
    cleanup(dir);
  }
});

test("getModel: DSF_MODEL env beats dsf.config.json", () => {
  const dir = makeConfigDir({ model: { planner: "anthropic/claude-haiku-4-5" } });
  try {
    process.env.DSF_MODEL = "anthropic/claude-opus-4-5";
    assert.equal(getModel("planner", dir).modelId, "claude-opus-4-5");
  } finally {
    cleanup(dir);
  }
});

test("getModel: config file in a parent directory is found by the walk-up", () => {
  const root = makeConfigDir({ model: { planner: "anthropic/claude-haiku-4-5" } });
  const nested = join(root, "a", "b");
  mkdirSync(nested, { recursive: true });
  try {
    assert.equal(getModel("planner", nested).modelId, "claude-haiku-4-5");
  } finally {
    cleanup(root);
  }
});

test("getModel: unknown provider raises MODEL_NOT_CONFIGURED AiError", () => {
  process.env.DSF_MODEL = "bogus-provider/fancy-model";
  assert.throws(
    () => getModel(),
    (err: unknown) => {
      assert.ok(isAiError(err), "expected an AiError");
      assert.equal((err as AiError).code, "MODEL_NOT_CONFIGURED");
      assert.ok(!(err as AiError).message.includes("anthropic/fancy-model"));
      return true;
    },
  );
});

test("resolveModelId: env > config > per-role default", () => {
  const dir = makeConfigDir({ model: { planner: "anthropic/claude-haiku-4-5" } });
  try {
    process.env.DSF_MODEL = "anthropic/claude-opus-4-5";
    assert.equal(resolveModelId("planner", dir), "anthropic/claude-opus-4-5");

    delete process.env.DSF_MODEL;
    assert.equal(resolveModelId("planner", dir), "anthropic/claude-haiku-4-5");
    assert.equal(
      resolveModelId("merge", dir),
      DEFAULT_MODEL_ID,
      "role without a config key falls back to the default",
    );
  } finally {
    cleanup(dir);
  }
});

test("parseModelId: splits provider/model and defaults a bare id to anthropic", () => {
  assert.deepEqual(parseModelId("anthropic/claude-sonnet-4-5"), {
    provider: "anthropic",
    modelId: "claude-sonnet-4-5",
  });
  // Provider ids containing slashes survive (openrouter/openai/o3).
  assert.deepEqual(parseModelId("openrouter/openai/o3"), {
    provider: "openrouter",
    modelId: "openai/o3",
  });
  assert.deepEqual(parseModelId("claude-sonnet-4-5"), {
    provider: "anthropic",
    modelId: "claude-sonnet-4-5",
  });
});