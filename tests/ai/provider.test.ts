// Ticket 02: `lib/ai/provider.ts` — model resolution. No network: the
// anthropic provider is constructed (side-effect free) and only its
// `provider`/`modelId`/`doGenerate` surface is asserted. The resolution
// precedence (L3SF_MODEL env > l3sf.config.json per-role > top-level > per-role
// default) is pinned here; subgraph wiring is covered by the planner and
// provider tests elsewhere.
//
// Note: a provider cutover flipped DEFAULT_PROVIDER from "anthropic" to "openai" and
// DEFAULT_MODEL_ID from "anthropic/claude-sonnet-4-5" to
// "openai/agnes-2.5-flash". Tests that construct a LanguageModel without an
// explicit anthropic/ prefix therefore require L3SF_OPENAI_BASE_URL /
// L3SF_OPENAI_API_KEY to be set (see the `before` hook below) so the OpenAI
// provider can be instantiated. The tests inspect `provider` and `modelId`
// only — they never call `doGenerate`, so stub values are safe.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DEFAULT_MODEL_ID,
  getModel,
  getOpenAIOutputLimit,
  parseModelId,
  resolveModelId,
} from "../../lib/ai/provider.ts";
import { AiError, isAiError } from "../../lib/ai/errors.ts";

// Snapshot the ambient L3SF_MODEL so tests never depend on the shell env.
const ambientL3sfModel = process.env.L3SF_MODEL;
// Snapshot ambient OpenAI env vars so we restore them after each test.
const ambientOpenaiBaseUrl = process.env.L3SF_OPENAI_BASE_URL;
const ambientOpenaiApiKey = process.env.L3SF_OPENAI_API_KEY;

function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), "l3sf-provider-test-"));
}

// A scratch dir that provably contains no l3sf.config.json at or above it
// (walk-up hits the tmpdir root, not the repo).
function makeConfigDir(config: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-provider-config-"));
  writeFileSync(join(dir, "l3sf.config.json"), JSON.stringify(config), "utf8");
  return dir;
}

// Stub OpenAI env vars so the openai provider can construct without a live
// gateway. Tests only inspect `provider` / `modelId` — they never call
// `doGenerate`. Restore after each test.
test.beforeEach(() => {
  process.env.L3SF_OPENAI_BASE_URL = "http://localhost:9/v1";
  process.env.L3SF_OPENAI_API_KEY = "stub";
});

test.afterEach(() => {
  // Restore L3SF_MODEL (snapshotted at module load).
  if (ambientL3sfModel === undefined) {
    delete process.env.L3SF_MODEL;
  } else {
    process.env.L3SF_MODEL = ambientL3sfModel;
  }
  // Restore OpenAI env vars.
  if (ambientOpenaiBaseUrl === undefined) {
    delete process.env.L3SF_OPENAI_BASE_URL;
  } else {
    process.env.L3SF_OPENAI_BASE_URL = ambientOpenaiBaseUrl;
  }
  if (ambientOpenaiApiKey === undefined) {
    delete process.env.L3SF_OPENAI_API_KEY;
  } else {
    process.env.L3SF_OPENAI_API_KEY = ambientOpenaiApiKey;
  }
});

test("getModel: returns a configured LanguageModel", () => {
  const model = getModel();
  assert.equal(typeof model.doGenerate, "function");
  assert.equal(model.provider, "openai.chat");
  assert.equal(model.modelId, "agnes-2.5-flash");
});

test("getModel: L3SF_MODEL env wins and names provider + modelId", () => {
  process.env.L3SF_MODEL = "anthropic/claude-opus-4-5";
  const model = getModel();
  assert.equal(model.provider, "anthropic.messages");
  assert.equal(model.modelId, "claude-opus-4-5");
});

test("getModel: a bare L3SF_MODEL id (no provider slash) resolves on the default provider", () => {
  process.env.L3SF_MODEL = "claude-sonnet-4-5";
  const model = getModel();
  assert.equal(model.provider, "openai.chat");
  assert.equal(model.modelId, "claude-sonnet-4-5");
});

test("getModel: per-role l3sf.config.json model beats the default", () => {
  const dir = makeConfigDir({ model: { planner: "anthropic/claude-haiku-4-5" } });
  try {
    const model = getModel("planner", dir);
    assert.equal(model.provider, "anthropic.messages");
    assert.equal(model.modelId, "claude-haiku-4-5");
    // A different role falls through to the shared default.
    const fallback = getModel("triage", dir);
    assert.equal(fallback.provider, "openai.chat");
    assert.equal(fallback.modelId, "agnes-2.5-flash");
  } finally {
    cleanup(dir);
  }
});

test("getModel: top-level l3sf.config.json model string is used when no per-role key", () => {
  const dir = makeConfigDir({ model: "anthropic/claude-opus-4-5" });
  try {
    assert.equal(getModel("triage", dir).modelId, "claude-opus-4-5");
    assert.equal(getModel(undefined, dir).modelId, "claude-opus-4-5");
  } finally {
    cleanup(dir);
  }
});

test("getModel: L3SF_MODEL env beats l3sf.config.json", () => {
  const dir = makeConfigDir({ model: { planner: "anthropic/claude-haiku-4-5" } });
  try {
    process.env.L3SF_MODEL = "anthropic/claude-opus-4-5";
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
  process.env.L3SF_MODEL = "bogus-provider/fancy-model";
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
    process.env.L3SF_MODEL = "anthropic/claude-opus-4-5";
    assert.equal(resolveModelId("planner", dir), "anthropic/claude-opus-4-5");

    delete process.env.L3SF_MODEL;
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

test("parseModelId: splits provider/model and defaults a bare id to the default provider", () => {
  assert.deepEqual(parseModelId("anthropic/claude-sonnet-4-5"), {
    provider: "anthropic",
    modelId: "claude-sonnet-4-5",
  });
  // Provider ids containing slashes survive (openrouter/openai/o3).
  assert.deepEqual(parseModelId("openrouter/openai/o3"), {
    provider: "openrouter",
    modelId: "openai/o3",
  });
  // Bare ids resolve onto the default provider (openai by default).
  assert.deepEqual(parseModelId("claude-sonnet-4-5"), {
    provider: "openai",
    modelId: "claude-sonnet-4-5",
  });
});

test("getOpenAIOutputLimit: per-role override beats the global default (Bug 05)", () => {
  const prev = {
    review: process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS_REVIEW,
    glob: process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS,
  };
  try {
    // 8192 is distinct from the default (16384) and from the global
    // env (4096) so the per-role branch is observable. Prior to the
    // default-raise, 16384 was used as the per-role value.
    process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS_REVIEW = "8192";
    process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS = "4096";
    // Per-role env beats everything (returns even when the cache holds a
    // different value, because the per-role check is the first branch).
    assert.equal(getOpenAIOutputLimit("review"), 8192);
    // A role with no override falls through to the cache/default.
    delete process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS_REVIEW;
    const triageLimit = getOpenAIOutputLimit("triage");
    assert.notEqual(
      triageLimit,
      8192,
      "no per-role override means the per-role branch must not fire",
    );
  } finally {
    if (prev.review === undefined) delete process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS_REVIEW;
    else process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS_REVIEW = prev.review;
    if (prev.glob === undefined) delete process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS;
    else process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS = prev.glob;
  }
});

test("getOpenAIOutputLimit: clamps per-role override to [MIN, MAX]", () => {
  const prev = {
    low: process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS_REVIEW,
    high: process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS_PLANNER,
    glob: process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS,
  };
  try {
    // Below the MIN — must clamp up, never starve the sub-agent.
    process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS_REVIEW = "16";
    assert.equal(getOpenAIOutputLimit("review"), 1024);
    // Above the MAX — must clamp down, never blow up the API call.
    process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS_PLANNER = "1000000";
    assert.equal(getOpenAIOutputLimit("planner"), 32768);
    // Negative or zero — invalid, must NOT take the per-role branch;
    // falls through to the cache/default (16384 when cache is empty).
    process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS_REVIEW = "-5";
    assert.notEqual(getOpenAIOutputLimit("review"), -5);
  } finally {
    if (prev.low === undefined) delete process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS_REVIEW;
    else process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS_REVIEW = prev.low;
    if (prev.high === undefined) delete process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS_PLANNER;
    else process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS_PLANNER = prev.high;
    if (prev.glob === undefined) delete process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS;
    else process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS = prev.glob;
  }
});