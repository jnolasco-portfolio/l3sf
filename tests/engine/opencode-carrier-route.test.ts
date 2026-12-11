// The carrier's route resolution (ADR-0030, bug 01 and bug 02 of the
// 2026-10-24 QA E2E sweep).
//
// Two defects meet here. The carrier named a model on the harness invocation
// only when a variable no documentation mentioned was set, so a documented
// configuration produced a dispatch on whatever model the harness resolved
// from its own registry and the ambient environment — on the sweep, a hosted
// provider the operator never configured. And the context window L3SF read,
// stored and printed was enforced by nothing, so the route report and the
// dispatch disagreed about the limit.
//
// These tests pin the route contract at the two seams that carry it: the
// resolved route, and the per-dispatch configuration written from it.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CARRIER_PROVIDER_ID,
  harnessModelOverride,
  resolveCarrierRoute,
} from "../../lib/engine/opencode-carrier-route.ts";
import { buildOpencodeConfig } from "../../lib/engine/opencode-carrier.ts";
import { DispatchError } from "../../lib/engine/dispatch-error.ts";
import { resolveModelRouteClient } from "../../lib/ai/model-route.ts";

/** The environment a dispatch resolves its route under. */
const ROUTE_ENV = {
  L3SF_MODEL: "Ornith-1.5-35B-A3B-GGUF-Q4_K_M",
  L3SF_OPENAI_BASE_URL: "http://lemonade:13305/v1",
  L3SF_OPENAI_API_KEY: "sk-dummy",
} as const;

/**
 * Runs a body with the route environment set and the carrier-specific
 * variables cleared, so a test never inherits the host's configuration.
 */
function withRouteEnv<T>(env: Record<string, string | undefined>, body: () => T): T {
  const keys = [
    "L3SF_MODEL",
    "L3SF_OPENAI_BASE_URL",
    "L3SF_OPENAI_API_KEY",
    "L3SF_OPENAI_CONTEXT_WINDOW",
    "L3SF_OPENAI_MAX_OUTPUT_TOKENS",
    "L3SF_OPENCODE_MODEL",
    "L3SF_OPENAI_MAX_OUTPUT_TOKENS_TRIAGE",
    "L3SF_OPENAI_MAX_OUTPUT_TOKENS_REVIEW",
  ];
  const previous = new Map<string, string | undefined>();
  for (const key of keys) {
    previous.set(key, process.env[key]);
    const value = env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return body();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("route: the documented model variable alone resolves the route", () => {
  const route = withRouteEnv(ROUTE_ENV, () => resolveCarrierRoute("triage"));

  assert.equal(route.modelId, `${CARRIER_PROVIDER_ID}/Ornith-1.5-35B-A3B-GGUF-Q4_K_M`);
  assert.equal(route.providerKey, CARRIER_PROVIDER_ID);
});

test("route: the provider declaration carries L3SF's endpoint and credentials", () => {
  const route = withRouteEnv(ROUTE_ENV, () => resolveCarrierRoute("triage"));

  assert.ok(route.provider !== null, "L3SF-resolved route always has a provider");
  assert.equal(route.provider.package, "@ai-sdk/openai-compatible");
  assert.equal(route.provider.settings?.baseURL, "http://lemonade:13305/v1");
  assert.equal(route.provider.settings?.apiKey, "sk-dummy");
});

test("route: the harness-native override is used verbatim", () => {
  const route = withRouteEnv(
    { ...ROUTE_ENV, L3SF_OPENCODE_MODEL: "Lemonade (hserver)/Ornith-1.5-35B-A3B-GGUF-Q4_K_M" },
    () => resolveCarrierRoute("triage"),
  );

  assert.equal(route.modelId, "Lemonade (hserver)/Ornith-1.5-35B-A3B-GGUF-Q4_K_M");
  assert.equal(route.providerKey, "Lemonade (hserver)");
});

test("route: the harness-native override takes precedence over the documented variable", () => {
  const route = withRouteEnv(
    { ...ROUTE_ENV, L3SF_MODEL: "some-other-model", L3SF_OPENCODE_MODEL: "prov/model" },
    () => resolveCarrierRoute("triage"),
  );

  assert.equal(route.modelId, "prov/model");
});

test("route: the override declares no provider — the endpoint stays the operator's", () => {
  const route = withRouteEnv(
    { ...ROUTE_ENV, L3SF_OPENCODE_MODEL: "Lemonade (hserver)/Ornith-1.5-35B-A3B-GGUF-Q4_K_M" },
    () => resolveCarrierRoute("triage"),
  );

  // The operator declared that provider; L3SF imposes nothing on it.
  assert.equal(route.provider, null);
});

test("route: an unset override reads as unset", () => {
  withRouteEnv(ROUTE_ENV, () => {
    assert.equal(harnessModelOverride(), null);
  });
  withRouteEnv({ ...ROUTE_ENV, L3SF_OPENCODE_MODEL: "   " }, () => {
    assert.equal(harnessModelOverride(), null);
  });
});

test("route: a non-OpenAI route names the model but declares no provider", () => {
  const route = withRouteEnv(
    { ...ROUTE_ENV, L3SF_MODEL: "anthropic/claude-sonnet-4-5" },
    () => resolveCarrierRoute("triage"),
  );

  // The carrier names the model so the harness resolves the provider from the
  // operator's own configuration — a missing provider is a loud failure, not
  // a silent substitution.
  assert.equal(route.modelId, "anthropic/claude-sonnet-4-5");
  assert.equal(route.providerKey, "anthropic");
  assert.equal(route.provider, null);
});

test("route: a missing endpoint is a typed refusal, not an untyped throw", () => {
  assert.throws(
    () =>
      withRouteEnv(
        { L3SF_MODEL: "some-model" },
        () => resolveCarrierRoute("triage"),
      ),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal(err.code, "SPAWN_FAILED");
      assert.match(err.message, /L3SF_OPENAI_BASE_URL|L3SF_OPENAI_API_KEY/);
      return true;
    },
  );
});

test("route: an unconfigured model is a typed refusal, not the built-in default", () => {
  // The operator configured nothing. The dispatch must refuse before spawning,
  // naming what is missing — never silently using the built-in default and
  // failing later at a gateway with an opaque error.
  assert.throws(
    () =>
      withRouteEnv(
        {},
        () => resolveCarrierRoute("triage"),
      ),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal(err.code, "SPAWN_FAILED");
      assert.match(err.message, /L3SF_MODEL/);
      return true;
    },
  );
});

test("route: the context window the route enforces is the one the route report prints", () => {
  // The defect this pins: the getter read a cache that only the provider
  // construction populated, so a carrier dispatch — which never constructs
  // the provider — read the default while the report read the configured
  // value. Two numbers, one configuration.
  const route = withRouteEnv(
    { ...ROUTE_ENV, L3SF_OPENAI_CONTEXT_WINDOW: "99999" },
    () => resolveCarrierRoute("triage"),
  );
  const report = withRouteEnv(
    { ...ROUTE_ENV, L3SF_OPENAI_CONTEXT_WINDOW: "99999" },
    () => resolveModelRouteClient("triage"),
  );

  assert.equal(route.contextWindow, 99999);
  assert.equal(report.context_window, 99999);
  assert.equal(route.contextWindow, report.context_window);
});

test("route: the configured context window reaches the provider declaration", () => {
  const route = withRouteEnv(
    { ...ROUTE_ENV, L3SF_OPENAI_CONTEXT_WINDOW: "99999" },
    () => resolveCarrierRoute("triage"),
  );

  assert.ok(route.provider !== null);
  assert.equal(
    route.provider.models["Ornith-1.5-35B-A3B-GGUF-Q4_K_M"]?.limit.context,
    99999,
  );
});

test("route: the role's effective output limit reaches the provider declaration", () => {
  const route = withRouteEnv(
    { ...ROUTE_ENV, L3SF_OPENAI_MAX_OUTPUT_TOKENS_REVIEW: "8192" },
    () => resolveCarrierRoute("review"),
  );

  assert.equal(route.outputLimit, 8192);
  assert.ok(route.provider !== null);
  assert.equal(
    route.provider.models["Ornith-1.5-35B-A3B-GGUF-Q4_K_M"]?.limit.output,
    8192,
  );
});

test("route: the global output limit reaches the provider declaration", () => {
  const route = withRouteEnv(
    { ...ROUTE_ENV, L3SF_OPENAI_MAX_OUTPUT_TOKENS: "4096" },
    () => resolveCarrierRoute("triage"),
  );

  assert.equal(route.outputLimit, 4096);
  assert.ok(route.provider !== null);
  assert.equal(
    route.provider.models["Ornith-1.5-35B-A3B-GGUF-Q4_K_M"]?.limit.output,
    4096,
  );
});

test("config: the provider declaration is written into the per-dispatch config", () => {
  const route = withRouteEnv(ROUTE_ENV, () => resolveCarrierRoute("triage"));
  const config = buildOpencodeConfig({
    role: "triage",
    workspaceRoot: "/tmp/ws",
    l3sfHome: "/opt/l3sf",
    envelopeOut: "/tmp/env.json",
    route,
  }) as {
    providers?: Record<string, { settings?: { baseURL?: string }; package?: string }>;
    mcp: Record<string, unknown>;
  };

  assert.ok(config.providers !== undefined, "the config declares a provider");
  assert.equal(
    config.providers![CARRIER_PROVIDER_ID]?.settings?.baseURL,
    "http://lemonade:13305/v1",
  );
  assert.equal(
    config.providers![CARRIER_PROVIDER_ID]?.package,
    "@ai-sdk/openai-compatible",
  );
  // The MCP block is still there — the bridge is how the role calls its
  // tools.
  assert.ok(config.mcp !== undefined);
});

test("config: a non-L3SF route writes no provider into the per-dispatch config", () => {
  const route = withRouteEnv(
    { ...ROUTE_ENV, L3SF_MODEL: "anthropic/claude-sonnet-4-5" },
    () => resolveCarrierRoute("triage"),
  );
  const config = buildOpencodeConfig({
    role: "triage",
    workspaceRoot: "/tmp/ws",
    l3sfHome: "/opt/l3sf",
    envelopeOut: "/tmp/env.json",
    route,
  }) as { providers?: Record<string, unknown> };

  assert.equal(config.providers, undefined);
});

test("config: the config's context limit equals the route report's context window", () => {
  const route = withRouteEnv(
    { ...ROUTE_ENV, L3SF_OPENAI_CONTEXT_WINDOW: "99999" },
    () => resolveCarrierRoute("triage"),
  );
  const report = withRouteEnv(
    { ...ROUTE_ENV, L3SF_OPENAI_CONTEXT_WINDOW: "99999" },
    () => resolveModelRouteClient("triage"),
  );
  const config = buildOpencodeConfig({
    role: "triage",
    workspaceRoot: "/tmp/ws",
    l3sfHome: "/opt/l3sf",
    envelopeOut: "/tmp/env.json",
    route,
  }) as {
    providers?: Record<string, { models?: Record<string, { limit?: { context?: number } }> }>;
  };

  const written = config.providers?.[CARRIER_PROVIDER_ID]?.models?.[
    "Ornith-1.5-35B-A3B-GGUF-Q4_K_M"
  ]?.limit?.context;

  assert.equal(written, report.context_window);
});
