// Carrier route resolution (ADR-0030).
//
// A role dispatch runs on the harness, and the harness picks the model unless
// it is told. The carrier tells it — but "told" used to mean a second
// variable (`L3SF_OPENCODE_MODEL`) that no documentation named, so an operator
// who set the documented one (`L3SF_MODEL`) got a dispatch on whatever model
// the harness resolved from its own registry and the ambient environment. On
// the 2026-10-24 QA E2E sweep that meant a hosted provider with a hosted
// provider's model, billed against a credential the operator never intended
// to use.
//
// This module is the one place where L3SF's route vocabulary meets the
// harness's. It answers three questions:
//
//   1. Which model does this dispatch run on?
//   2. Which provider declaration does the harness need to resolve it?
//   3. What limits does the harness enforce against it?
//
// The answers come from L3SF's own route resolution — the same resolution
// `l3sf route` reports — so the route report and the dispatch cannot drift.

import {
  getOpenAIContextWindow,
  getOpenAIOutputLimit,
  parseModelId,
  resolveModelIdWithSource,
  resolveOpenAIConfig,
} from "../ai/provider.ts";
import { DispatchError } from "./dispatch-error.ts";
import type { Role } from "./langgraph/roles.ts";

/**
 * The provider name the carrier declares for a L3SF-resolved route.
 *
 * The harness's provider namespace is its own; L3SF's is not. The carrier
 * declares its own provider entry so the dispatch's route comes from L3SF's
 * configuration rather than from the operator's global harness configuration
 * or from ambient credentials.
 */
export const CARRIER_PROVIDER_ID = "l3sf-openai";

/**
 * The provider declaration the harness needs to resolve a model.
 *
 * The harness's provider shape is the reference: an OpenAI-compatible
 * provider package, a base URL, and the model entry carrying its limits.
 * `settings` is absent when the provider's endpoint comes from the operator's
 * own harness configuration — the per-dispatch declaration then carries only
 * the limits, and the harness merges the two.
 */
export interface CarrierProvider {
  readonly name: string;
  readonly package: string;
  readonly settings?: {
    readonly baseURL: string;
    readonly apiKey: string;
  };
  readonly models: Readonly<
    Record<
      string,
      {
        readonly name: string;
        readonly limit: { readonly context: number; readonly output: number };
      }
    >
  >;
}

/** A dispatch's resolved route. */
export interface CarrierRoute {
  /** The harness model id: the provider id and the model id, joined. */
  readonly modelId: string;
  /** The provider key the declaration is filed under. */
  readonly providerKey: string;
  /**
   * The provider declaration the harness resolves the model against.
   *
   * Null when the provider is the operator's own: L3SF declares nothing for a
   * model the operator configured in their own harness configuration.
   */
  readonly provider: CarrierProvider | null;
  /** The declared context window. */
  readonly contextWindow: number;
  /** The effective output limit for the dispatched role. */
  readonly outputLimit: number;
}

/**
 * The harness-native override, when set.
 *
 * `L3SF_OPENCODE_MODEL` names a harness provider id directly (`provider/model`
 * in the harness's vocabulary). It exists for operators whose harness
 * provider has no L3SF equivalent, and it takes precedence over the L3SF route
 * when it is set.
 */
export function harnessModelOverride(): string | null {
  const value = (process.env.L3SF_OPENCODE_MODEL ?? "").trim();
  return value.length > 0 ? value : null;
}

/**
 * The L3SF route for a role, expressed in the harness's vocabulary.
 *
 * Throws a typed refusal when the route cannot be resolved. A dispatch that
 * cannot name a model refuses before it spawns — it never falls through to a
 * harness default, because a silent fallback to a hosted provider is the most
 * expensive failure available and it is invisible until the bill arrives.
 */
export function resolveCarrierRoute(role: Role, cwd?: string): CarrierRoute {
  const override = harnessModelOverride();
  if (override !== null) {
    // The override is the harness's own vocabulary, so its provider is the
    // operator's to declare. L3SF declares nothing: the endpoint, the
    // credentials and the limits belong to the operator's own provider entry.
    const { provider } = parseModelId(override);
    return {
      modelId: override,
      providerKey: provider,
      provider: null,
      contextWindow: getOpenAIContextWindow(),
      outputLimit: getOpenAIOutputLimit(role),
    };
  }

  const resolved = resolveModelIdWithSource(role, cwd);
  if (resolved.source === "default") {
    // The operator configured nothing. Dispatching the built-in default
    // would fail later at the gateway with an opaque error; refusing here
    // names the configuration that is missing.
    throw new DispatchError(
      "SPAWN_FAILED",
      role,
      "no model is configured for this dispatch: set L3SF_MODEL, or a 'model' field in " +
        "l3sf.config.json, or L3SF_OPENCODE_MODEL for a harness-native provider/model id",
    );
  }

  const { provider, modelId } = parseModelId(resolved.id);
  if (provider !== "openai") {
    // The carrier's provider declaration is an OpenAI-compatible one, so a
    // route on another provider has no declaration to carry. The model is
    // still named — the harness resolves the provider from the operator's own
    // configuration, and a provider it does not have is a loud failure, not
    // a silent substitution.
    return {
      modelId: resolved.id,
      providerKey: provider,
      provider: null,
      contextWindow: getOpenAIContextWindow(),
      outputLimit: getOpenAIOutputLimit(role),
    };
  }

  return {
    modelId: `${CARRIER_PROVIDER_ID}/${modelId}`,
    providerKey: CARRIER_PROVIDER_ID,
    provider: l3sfProviderFor(modelId, role),
    contextWindow: getOpenAIContextWindow(),
    outputLimit: getOpenAIOutputLimit(role),
  };
}

/**
 * The provider declaration for a L3SF-resolved route.
 *
 * The endpoint and the credentials come from L3SF's OpenAI-compatible
 * settings, so the dispatch's route is L3SF's configuration. The limits come
 * from the same resolver the route report reads, so the number the operator
 * sees in the route report is the number the harness enforces.
 */
function l3sfProviderFor(modelId: string, role: Role): CarrierProvider {
  const config = resolveCarrierOpenAIConfig(role);
  return {
    name: "L3SF OpenAI-compatible",
    package: "@ai-sdk/openai-compatible",
    settings: {
      baseURL: config.baseURL,
      apiKey: config.apiKey,
    },
    models: {
      [modelId]: {
        name: modelId,
        limit: {
          context: getOpenAIContextWindow(),
          output: getOpenAIOutputLimit(role),
        },
      },
    },
  };
}

/**
 * The OpenAI-compatible settings, as a typed refusal when they are absent.
 *
 * `resolveOpenAIConfig()` throws when the endpoint or the key is missing.
 * That is a configuration failure the operator can act on, so it becomes one
 * of the carrier's typed refusals rather than an untyped throw.
 */
function resolveCarrierOpenAIConfig(role: Role): {
  readonly baseURL: string;
  readonly apiKey: string;
} {
  try {
    return resolveOpenAIConfig();
  } catch (err) {
    throw new DispatchError(
      "SPAWN_FAILED",
      role,
      `the dispatch route cannot be resolved: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * The provider declaration for a harness-native route.
 *
 * Nothing is declared: the endpoint, the credentials and the limits belong to
 * the operator's own provider entry, and L3SF has no configuration of its own
 * to impose on a model the operator declared. The harness resolves the model
 * against the operator's configuration, and a provider it does not have is a
 * loud failure rather than a silent substitution.
 */
