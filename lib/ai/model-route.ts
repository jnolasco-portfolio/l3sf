// The active model route (ADR-0026's provider seam, surfaced).
//
// The route is more than a model id. The same checkpoint served at a
// different quantization, or with the reasoning budget changed, is a
// different measurement — and the quantization and the reasoning
// configuration live on the model server, not in the client.
//
// The client-side half of the route is what the engine resolves: the model
// id, the provider, the endpoint, the output-token cap, the context window,
// and the request timeout. The server-side half is what the server
// advertises: the checkpoint, the quantization, the context size, and the
// reasoning configuration.
//
// This module reports the client half unconditionally and the server half
// when the endpoint answers. An unreachable endpoint is a fact about the
// report, not an error.

import { parseModelId, resolveModelId, resolveOpenAIConfig } from "./provider.ts";

/** The client-side half of the route. */
export interface ModelRouteClient {
  /** The model id the engine resolves for the role. */
  readonly model: string;
  /** The provider segment of the model id. */
  readonly provider: string;
  /** The model segment of the model id. */
  readonly model_id: string;
  /** The OpenAI-compatible endpoint. */
  readonly base_url: string;
  /** The per-request output-token cap. */
  readonly max_output_tokens: number;
  /** The declared context window. */
  readonly context_window: number;
  /** The request timeout, milliseconds. */
  readonly timeout_ms: number;
}

/** The server-side half of the route, when the endpoint advertises it. */
export interface ModelRouteServing {
  /** The server's id for the serving model. */
  readonly serving_id: string;
  /** The checkpoint the server loaded. */
  readonly checkpoint: string;
  /** The quantization, read off the checkpoint's `:Q4_K_M` style suffix. */
  readonly quantization: string | null;
  /** The context size the server is serving with. */
  readonly context_length: number | null;
  /** The declared maximum context window. */
  readonly max_context_window: number | null;
  /** The reasoning configuration, as the server's own arguments state it. */
  readonly reasoning: string | null;
  /** The server's launch arguments, verbatim. */
  readonly launch_args: string | null;
}

export interface ModelRoute {
  readonly client: ModelRouteClient;
  /** Null when the endpoint did not answer. */
  readonly serving: ModelRouteServing | null;
  /** Why the serving half is missing, when it is. */
  readonly serving_unavailable: string | null;
}

/** The client-side route for a role. */
export function resolveModelRouteClient(
  role?: string,
  cwd?: string,
): ModelRouteClient {
  const model = resolveModelId(role, cwd);
  const { provider, modelId } = parseModelId(model);
  const config = resolveOpenAIConfig();
  return {
    model,
    provider,
    model_id: modelId,
    base_url: config.baseURL,
    max_output_tokens: config.maxOutputTokens,
    context_window: config.contextWindow,
    timeout_ms: config.timeoutMs,
  };
}

// The checkpoint suffix carries the quantization: a llama.cpp GGUF
// checkpoint is named `<repo>:<quant>`, e.g.
// `ornith-ai/Ornith-1.5-35B-A3B-GGUF:Q4_K_M`.
const QUANT_PATTERN = /:([A-Za-z0-9_.-]+)$/;

/** Reads the quantization off a checkpoint name. Null when it carries none. */
export function quantizationOf(checkpoint: string): string | null {
  const match = QUANT_PATTERN.exec(checkpoint);
  return match?.[1] ?? null;
}

// The server's launch arguments carry the reasoning configuration as
// `--reasoning on` and, when the route sets one, `--reasoning-budget N`.
const REASONING_PATTERN = /--reasoning(?:-budget)?[= ]\S+/g;

/** Reads the reasoning configuration out of a launch-arguments string. */
export function reasoningOf(launchArgs: string | null): string | null {
  if (launchArgs === null) return null;
  const matches = launchArgs.match(REASONING_PATTERN);
  if (matches === null || matches.length === 0) return null;
  return matches.join(" ");
}

interface ServerModelEntry {
  id?: unknown;
  checkpoint?: unknown;
  context_length?: unknown;
  max_context_window?: unknown;
  recipe_options?: { llamacpp_args?: unknown } | unknown;
}

/**
 * Parses the server's advertised model list into the serving half of the
 * route. The server's list is matched on the model id: the server's own
 * id for the model, falling back to the checkpoint.
 */
export function parseServingRoute(
  body: unknown,
  client: ModelRouteClient,
): ModelRouteServing | null {
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) return null;
  const entries = data as ServerModelEntry[];
  const wanted = client.model_id;
  const entry =
    entries.find((e) => typeof e.id === "string" && e.id === wanted) ??
    entries.find(
      (e) =>
        typeof e.checkpoint === "string" &&
        e.checkpoint.toLowerCase().includes(wanted.toLowerCase()),
    );
  if (entry === undefined) return null;
  const recipe =
    typeof entry.recipe_options === "object" && entry.recipe_options !== null
      ? (entry.recipe_options as { llamacpp_args?: unknown })
      : null;
  const launchArgs =
    recipe !== null && typeof recipe.llamacpp_args === "string"
      ? recipe.llamacpp_args
      : null;
  const checkpoint = typeof entry.checkpoint === "string" ? entry.checkpoint : null;
  return {
    serving_id: typeof entry.id === "string" ? entry.id : client.model,
    checkpoint: checkpoint ?? "",
    quantization: checkpoint !== null ? quantizationOf(checkpoint) : null,
    context_length:
      typeof entry.context_length === "number" ? entry.context_length : null,
    max_context_window:
      typeof entry.max_context_window === "number" ? entry.max_context_window : null,
    reasoning: reasoningOf(launchArgs),
    launch_args: launchArgs,
  };
}

/**
 * Fetches the server's advertised model list. Returns null when the
 * endpoint does not answer — an unreachable endpoint is a fact about the
 * route, not an error.
 */
export async function fetchServingRoute(
  client: ModelRouteClient,
  fetchImpl: typeof fetch = fetch,
): Promise<ModelRouteServing | null> {
  try {
    const response = await fetchImpl(`${client.base_url.replace(/\/+$/, "")}/models`, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return null;
    const body = (await response.json()) as unknown;
    return parseServingRoute(body, client);
  } catch {
    return null;
  }
}

/** The full route, with the server half when the endpoint answers. */
export async function resolveModelRoute(
  role?: string,
  cwd?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ModelRoute> {
  const client = resolveModelRouteClient(role, cwd);
  const serving = await fetchServingRoute(client, fetchImpl);
  return {
    client,
    serving,
    serving_unavailable:
      serving === null
        ? `the endpoint ${client.base_url} did not advertise a serving recipe`
        : null,
  };
}

/** Renders the route as a block an operator can paste into a report. */
export function formatModelRoute(route: ModelRoute): string {
  const lines: string[] = [];
  lines.push(`model:            ${route.client.model}`);
  lines.push(`provider:         ${route.client.provider}`);
  lines.push(`base_url:         ${route.client.base_url}`);
  lines.push(`max_output_tokens:${route.client.max_output_tokens}`);
  lines.push(`context_window:   ${route.client.context_window}`);
  lines.push(`timeout_ms:       ${route.client.timeout_ms}`);
  if (route.serving === null) {
    lines.push(`serving:          unavailable — ${route.serving_unavailable ?? "unknown"}`);
    return lines.join("\n");
  }
  const s = route.serving;
  lines.push(`serving_id:       ${s.serving_id}`);
  lines.push(`checkpoint:       ${s.checkpoint}`);
  lines.push(`quantization:     ${s.quantization ?? "unknown"}`);
  lines.push(`context_length:   ${s.context_length ?? "unknown"}`);
  lines.push(`max_context_window:${s.max_context_window ?? "unknown"}`);
  lines.push(`reasoning:        ${s.reasoning ?? "none"}`);
  return lines.join("\n");
}
