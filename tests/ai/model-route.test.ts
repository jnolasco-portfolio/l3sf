// The model route (ticket `implementation-ground-truth/03`).
//
// The route is more than a model id: the same checkpoint served at a
// different quantization, or with the reasoning budget changed, is a
// different measurement. The client-side half is what the engine resolves;
// the server-side half is what the server advertises.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  formatModelRoute,
  parseServingRoute,
  quantizationOf,
  reasoningOf,
  resolveModelRouteClient,
  type ModelRouteClient,
} from "../../lib/ai/model-route.ts";

const CLIENT: ModelRouteClient = {
  model: "Ornith-1.5-35B-A3B-GGUF-Q4_K_M",
  provider: "openai",
  model_id: "Ornith-1.5-35B-A3B-GGUF-Q4_K_M",
  base_url: "http://lemonade:13305/v1",
  max_output_tokens: 16384,
  context_window: 131072,
  timeout_ms: 1800000,
};

const SERVER_BODY = {
  data: [
    {
      id: "Ling-3.0-tiny-GGUF-Q8_0",
      checkpoint: "inclusionAI/Ling-3.0-tiny-GGUF:Q8_0",
      context_length: 131072,
      max_context_window: 131072,
      recipe_options: { llamacpp_args: "--reasoning on" },
    },
    {
      id: "Ornith-1.5-35B-A3B-GGUF-Q4_K_M",
      checkpoint: "ornith-ai/Ornith-1.5-35B-A3B-GGUF:Q4_K_M",
      context_length: 131072,
      max_context_window: 262144,
      recipe_options: {
        llamacpp_args:
          "-np 1 --reasoning on --reasoning-budget 8192 --temp 0.6 --cache-type-k q4_0",
      },
    },
  ],
};

test("model route: the quantization is read off the checkpoint's suffix", () => {
  assert.equal(
    quantizationOf("ornith-ai/Ornith-1.5-35B-A3B-GGUF:Q4_K_M"),
    "Q4_K_M",
  );
  assert.equal(quantizationOf("unsloth/Qwen3.6-35B:UD-IQ4_XS"), "UD-IQ4_XS");
  assert.equal(quantizationOf("no-quantization-here"), null);
});

test("model route: the reasoning configuration is read off the launch arguments", () => {
  assert.equal(
    reasoningOf("-np 1 --reasoning on --reasoning-budget 8192 --temp 0.6"),
    "--reasoning on --reasoning-budget 8192",
  );
  assert.equal(reasoningOf("--reasoning on"), "--reasoning on");
  assert.equal(reasoningOf("--temp 0.6"), null);
  assert.equal(reasoningOf(null), null);
});

test("model route: the serving half names the model the client asked for", () => {
  const serving = parseServingRoute(SERVER_BODY, CLIENT);
  assert.ok(serving !== null);
  assert.equal(serving.serving_id, "Ornith-1.5-35B-A3B-GGUF-Q4_K_M");
  assert.equal(serving.checkpoint, "ornith-ai/Ornith-1.5-35B-A3B-GGUF:Q4_K_M");
  assert.equal(serving.quantization, "Q4_K_M");
  assert.equal(serving.context_length, 131072);
  assert.equal(serving.max_context_window, 262144);
  assert.equal(serving.reasoning, "--reasoning on --reasoning-budget 8192");
});

test("model route: a server list without the model yields no serving half", () => {
  const other = { ...CLIENT, model_id: "some-other-model" };
  assert.equal(parseServingRoute(SERVER_BODY, other), null);
});

test("model route: a body that is not a model list yields no serving half", () => {
  assert.equal(parseServingRoute({}, CLIENT), null);
  assert.equal(parseServingRoute({ data: "nope" }, CLIENT), null);
});

test("model route: the report names the route and, when known, the serving recipe", () => {
  const rendered = formatModelRoute({
    client: CLIENT,
    serving: parseServingRoute(SERVER_BODY, CLIENT),
    serving_unavailable: null,
  });
  assert.match(rendered, /model:\s+Ornith-1\.5-35B-A3B-GGUF-Q4_K_M/);
  assert.match(rendered, /base_url:\s+http:\/\/lemonade:13305\/v1/);
  assert.match(rendered, /quantization:\s+Q4_K_M/);
  assert.match(rendered, /reasoning:\s+--reasoning on --reasoning-budget 8192/);
});

test("model route: an unreachable endpoint is a note, not an error", () => {
  const rendered = formatModelRoute({
    client: CLIENT,
    serving: null,
    serving_unavailable: "the endpoint http://lemonade:13305/v1 did not advertise a serving recipe",
  });
  assert.match(rendered, /serving:\s+unavailable/);
  // The client-side half is still reported.
  assert.match(rendered, /model:\s+Ornith-1\.5-35B-A3B-GGUF-Q4_K_M/);
});

test("model route: the client-side route resolves the model and the caps", () => {
  const original = process.env["L3SF_MODEL"];
  const originalBase = process.env["L3SF_OPENAI_BASE_URL"];
  const originalKey = process.env["L3SF_OPENAI_API_KEY"];
  const originalTokens = process.env["L3SF_OPENAI_MAX_OUTPUT_TOKENS"];
  try {
    process.env["L3SF_MODEL"] = "Ornith-1.5-35B-A3B-GGUF-Q4_K_M";
    process.env["L3SF_OPENAI_BASE_URL"] = "http://lemonade:13305/v1";
    process.env["L3SF_OPENAI_API_KEY"] = "test-key";
    process.env["L3SF_OPENAI_MAX_OUTPUT_TOKENS"] = "16384";
    const client = resolveModelRouteClient("implement");
    assert.equal(client.model, "Ornith-1.5-35B-A3B-GGUF-Q4_K_M");
    assert.equal(client.provider, "openai");
    assert.equal(client.model_id, "Ornith-1.5-35B-A3B-GGUF-Q4_K_M");
    assert.equal(client.base_url, "http://lemonade:13305/v1");
    assert.equal(client.max_output_tokens, 16384);
  } finally {
    if (original === undefined) delete process.env["L3SF_MODEL"];
    else process.env["L3SF_MODEL"] = original;
    if (originalBase === undefined) delete process.env["L3SF_OPENAI_BASE_URL"];
    else process.env["L3SF_OPENAI_BASE_URL"] = originalBase;
    if (originalKey === undefined) delete process.env["L3SF_OPENAI_API_KEY"];
    else process.env["L3SF_OPENAI_API_KEY"] = originalKey;
    if (originalTokens === undefined) delete process.env["L3SF_OPENAI_MAX_OUTPUT_TOKENS"];
    else process.env["L3SF_OPENAI_MAX_OUTPUT_TOKENS"] = originalTokens;
  }
});
