// Model provider (ticket 02). `getModel(roleHint?, cwd?)` resolves a
// configured `LanguageModel` for a role's subgraph, and `resolveModelId`
// does the pure string-resolution half so tests can pin precedence without
// touching a provider.
//
// Resolution precedence (first match wins):
//   1. `L3SF_MODEL` env var (a full "provider/model" id, e.g.
//      `anthropic/claude-sonnet-4-5`).
//   2. `l3sf.config.json` `model` field, walked up from `cwd`
//      (`<role>` key first, then a top-level string). Mirrors the spec's
//      open-question recommendation (spec § Further Notes): per-role config
//      beats the single default, and `L3SF_MODEL` is the ambient escape
//      hatch.
//   3. A sensible per-role default (`DEFAULT_MODEL_IDS`), shared today.
//
// The id format is `"provider/model"`. An id without a `"/"` is treated as
// a model id on the default provider (`anthropic`). Only providers with a
// wired `@ai-sdk` adapter can be resolved; anything else raises
// `AiError` `MODEL_NOT_CONFIGURED` at resolution time (construction is
// side-effect free — the network is only touched on the first model call).
//
// It stays out of the runtime contract (spec § Further Notes): verb
// handlers never call this directly; the subgraphs and the carrier's route
// resolution do.
import { createAnthropic, type AnthropicProvider } from "@ai-sdk/anthropic";
import { createOpenAI, type OpenAIProvider } from "@ai-sdk/openai";
// `LanguageModelV4` is not re-exported from `ai` (its `LanguageModel` union
// includes bare model-id strings); the concrete adapter type lives on
// `@ai-sdk/provider`, which both `ai` and `@ai-sdk/anthropic` depend on.
import type { LanguageModelV4 } from "@ai-sdk/provider";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { z } from "zod";

import { AiError } from "./errors.ts";

// The default provider and the shared fallback model. Keep the id in the
// `provider/model` form so `L3SF_MODEL`/config examples stay copy-pasteable.
export const DEFAULT_PROVIDER = "openai";
export const DEFAULT_MODEL_ID = "openai/agnes-2.5-flash";

// Network timeout default (milliseconds). A long-running implement loop can
// spend minutes generating a large envelope on a local model; the global
// fetch timeout must exceed that ceiling so the tool-loop's step budget,
// not a hard socket timeout, decides when the call aborts. Default 30 min
// matches the longest empirically observed role turn; bump with
// L3SF_OPENAI_TIMEOUT_MS.
function parseTimeoutMs(value: string | undefined): number {
  const n = Number.parseInt(value ?? "", 10);
  if (Number.isFinite(n) && n > 0) return n;
  return 30 * 60 * 1000;
}

// OpenAI-compatible endpoint. Read from env so a local freellmapi gateway
// (or any OpenAI-compatible proxy) can be used without editing source.
// `L3SF_OPENAI_*` takes precedence over the bare `OPENAI_*` aliases.
export function resolveOpenAIConfig(): {
  readonly baseURL: string;
  readonly apiKey: string;
  readonly maxOutputTokens: number;
  readonly contextWindow: number;
  readonly timeoutMs: number;
} {
  const baseURL =
    process.env.L3SF_OPENAI_BASE_URL?.trim() ?? process.env.OPENAI_BASE_URL?.trim();
  const apiKey =
    process.env.L3SF_OPENAI_API_KEY?.trim() ?? process.env.OPENAI_API_KEY?.trim();
  if (baseURL === undefined || baseURL.length === 0) {
    throw new AiError(
      "MODEL_NOT_CONFIGURED",
      "no OpenAI-compatible endpoint configured: set L3SF_OPENAI_BASE_URL " +
        "(or OPENAI_BASE_URL) before using an openai/ model id.",
    );
  }
  if (apiKey === undefined || apiKey.length === 0) {
    throw new AiError(
      "MODEL_NOT_CONFIGURED",
      "no OpenAI-compatible API key configured: set L3SF_OPENAI_API_KEY " +
        "(or OPENAI_API_KEY) before using an openai/ model id.",
    );
  }
  const maxOutputTokens = clampOutputTokens(
    parsePositiveInt(
      process.env.L3SF_OPENAI_MAX_OUTPUT_TOKENS,
      DEFAULT_OUTPUT_TOKENS,
    ),
  );
  const contextWindow = parsePositiveInt(
    process.env.L3SF_OPENAI_CONTEXT_WINDOW,
    DEFAULT_CONTEXT_WINDOW,
  );
  const timeoutMs = parseTimeoutMs(
    process.env.L3SF_OPENAI_TIMEOUT_MS,
  );
  return { baseURL, apiKey, maxOutputTokens, contextWindow, timeoutMs };
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim().length === 0) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed) || parsed <= 0) return fallback;
  return parsed;
}

// Output-token safe guard. The default is raised from 4096 to 16384
// because L3SF's primary workload runs against local reasoning models
// (Ornith-1.5-35B, Qwen, Llama-3, Mistral) rather than frontier models
// — local models produce longer sub-agent envelopes per turn and need
// more headroom than frontier models do. Values are clamped to
// [MIN_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS] so a typo in the env var
// (or a model with a smaller output window) cannot blow up the API
// call or starve a sub-agent. Frontier-model operators who need less
// can set a smaller env value; raising above MAX is silently capped.
export const MIN_OUTPUT_TOKENS = 1024;
export const MAX_OUTPUT_TOKENS = 32768;
export const DEFAULT_OUTPUT_TOKENS = 16384;

// The default context window. The same default the configuration reads, so
// the fallback and the configured value agree when nothing is set.
export const DEFAULT_CONTEXT_WINDOW = 131072;

function clampOutputTokens(value: number): number {
  return Math.max(MIN_OUTPUT_TOKENS, Math.min(MAX_OUTPUT_TOKENS, value));
}

// Per-role fallbacks. Every role shares the sensible default today; a role
// that needs a cheaper/faster model lists it here.
const DEFAULT_MODEL_IDS: Readonly<Record<string, string>> = {
  planner: DEFAULT_MODEL_ID,
  triage: DEFAULT_MODEL_ID,
  refine: DEFAULT_MODEL_ID,
  implement: DEFAULT_MODEL_ID,
  ci: DEFAULT_MODEL_ID,
  review: DEFAULT_MODEL_ID,
  verify: DEFAULT_MODEL_ID,
  merge: DEFAULT_MODEL_ID,
};

// The slice of `l3sf.config.json` this module reads. Unknown keys (policy,
// workspace, ...) are ignored — later tickets own them.
const L3sfModelConfigSchema = z
  .object({
    model: z.union([z.string().min(1), z.record(z.string(), z.string().min(1))])
      .optional(),
  })
  .passthrough();

type L3sfModelConfig = z.infer<typeof L3sfModelConfigSchema>;

// Lazily-created provider handles. Construction is side-effect free (no env
// read, no network), but keeping a single instance per provider avoids
// re-creating it on every `getModel` call.
let anthropicProvider: AnthropicProvider | undefined;
let openaiProvider: OpenAIProvider | undefined;

/**
 * Returns the configured output token limit for the active OpenAI provider.
 * Used by the tool loop to cap individual `generateText` calls so a
 * runaway model cannot exhaust the network timeout.
 *
 * Bug 05 fix: a per-role override `L3SF_OPENAI_MAX_OUTPUT_TOKENS_<ROLE>`
 * (e.g. `L3SF_OPENAI_MAX_OUTPUT_TOKENS_REVIEW`) is honored before the
 * global `L3SF_OPENAI_MAX_OUTPUT_TOKENS` / `DEFAULT_OUTPUT_TOKENS` (16384)
 * fallback. The review role's envelope (flat frame + `review_analysis` +
 * `findings[]`) can exceed the default on a non-trivial diff and was
 * producing a fatal `finishReason: "length"` truncation; the override lets
 * a target bump just the heavy roles without raising the global ceiling.
 */
export function getOpenAIOutputLimit(role?: string): number {
  if (role !== undefined) {
    const perRole = process.env[`L3SF_OPENAI_MAX_OUTPUT_TOKENS_${role.toUpperCase()}`];
    // `0` is the invalid sentinel; `parsePositiveInt` returns the fallback
    // when the value is missing or unparseable, so a non-positive result
    // means "no usable per-role override" and we fall through.
    const parsed = parsePositiveInt(perRole, 0);
    if (parsed > 0) return clampOutputTokens(parsed);
  }
  // The configured value, not the cached one: `_openAILimits` is populated
  // only when the OpenAI provider is constructed, and a caller that never
  // builds a provider (the opencode carrier never does — it hands the route
  // to the harness) would otherwise read the default and silently disagree
  // with the route report, which reads `resolveOpenAIConfig()` directly.
  return configuredOutputTokens();
}

/**
 * Returns the configured context window.
 *
 * Read from the configuration, not from the provider cache: the cache is
 * populated only when the OpenAI provider is constructed, so a carrier
 * dispatch — which never constructs it — would read the default instead of
 * the configured window and would enforce a limit the operator never set.
 */
export function getOpenAIContextWindow(): number {
  return configuredContextWindow();
}

/**
 * The configured output-token cap, read from the environment on every call.
 *
 * `resolveOpenAIConfig()` throws when the endpoint or the key is missing.
 * The limit getters must not throw for a missing endpoint: a caller asking
 * "what is the cap?" deserves the configured answer, and the endpoint's
 * absence is a separate failure the route resolution reports.
 */
function configuredOutputTokens(): number {
  try {
    return resolveOpenAIConfig().maxOutputTokens;
  } catch {
    return DEFAULT_OUTPUT_TOKENS;
  }
}

/** The configured context window, read from the environment on every call. */
function configuredContextWindow(): number {
  try {
    return resolveOpenAIConfig().contextWindow;
  } catch {
    return DEFAULT_CONTEXT_WINDOW;
  }
}
function providerFactory(name: string): ((modelId: string) => LanguageModelV4) | undefined {
  switch (name) {
    case "anthropic": {
      anthropicProvider ??= createAnthropic({});
      const provider = anthropicProvider;
      return (modelId) => provider(modelId);
    }
    case "openai": {
      return (modelId) => {
        if (openaiProvider === undefined) {
          const { baseURL, apiKey, timeoutMs } = resolveOpenAIConfig();
          // `maxRetries: 0` prevents the SDK from retrying the whole turn on
          // transient failures — with a long timeout that would multiply the
          // wall time. When retries are needed (TIMEOUT / RATE_LIMITED), the
          // caller (`withTransientRetry`) already applies exponential backoff.
          //
          // Bug 05 fix: set an explicit HTTP fetch timeout so network stalls
          // (lemonade `CURL error: Timeout was reached` + aborted streaming
          // responses) surface as a typed `NETWORK_TIMEOUT` error instead of
          // hanging until Node's default socket timeout kills the process.
          openaiProvider = createOpenAI({
            baseURL,
            apiKey,
            // `fetch` is the per-provider hook the OpenAI adapter exposes; it
            // replaces the `fetch` used for every HTTP call under this provider
            // without touching the AI SDK's own streaming plumbing.
            fetch: ((fetcher) => {
              return async (url, init) => {
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), timeoutMs);
                try {
                  return await fetcher(url, {
                    ...(init ?? {}),
                    signal: controller.signal,
                  });
                } catch (err) {
                  if (
                    err instanceof DOMException &&
                    err.name === "AbortError"
                  ) {
                    throw new AiError(
                      "NETWORK_TIMEOUT",
                      `network call to ${String(url)} aborted after ${timeoutMs}ms`,
                      { cause: err },
                    );
                  }
                  throw err;
                } finally {
                  clearTimeout(timer);
                }
              };
            })(globalThis.fetch.bind(globalThis)),
          });
        }
        return openaiProvider.chat(modelId);
      };
    }
    default:
      return undefined;
  }
}

export interface ParsedModelId {
  provider: string;
  modelId: string;
}

// Splits a `provider/model` id. A bare id (no `/`) resolves onto the
// default provider. Everything after the first `/` is the model id, so
// provider ids containing slashes (e.g. `openrouter/openai/o3`) survive.
export function parseModelId(id: string): ParsedModelId {
  const slash = id.indexOf("/");
  if (slash === -1) return { provider: DEFAULT_PROVIDER, modelId: id };
  return { provider: id.slice(0, slash), modelId: id.slice(slash + 1) };
}

// Resolves the model id string for a role without constructing a model.
// Reads `L3SF_MODEL` from the ambient env and `l3sf.config.json` walked up
// from `cwd` (default `process.cwd()`).
export function resolveModelId(roleHint?: string, cwd?: string): string {
  return resolveModelIdWithSource(roleHint, cwd).id;
}

/**
 * Where a resolved model id came from.
 *
 * `env` — the `L3SF_MODEL` environment variable.
 * `config` — the `model` field of a `l3sf.config.json`.
 * `default` — the built-in fallback, used when neither is set.
 */
export type ModelIdSource = "env" | "config" | "default";

export interface ResolvedModelId {
  readonly id: string;
  readonly source: ModelIdSource;
}

/**
 * Resolves a model id and reports where it came from.
 *
 * The source is what tells a caller whether the operator configured anything.
 * A caller that must not fall through to a default — the carrier, which
 * names the model on the harness invocation — needs to know that the id it
 * holds is the built-in fallback rather than a choice.
 */
export function resolveModelIdWithSource(
  roleHint?: string,
  cwd?: string,
): ResolvedModelId {
  const envModel = process.env.L3SF_MODEL?.trim();
  if (envModel !== undefined && envModel.length > 0) return { id: envModel, source: "env" };

  const config = readL3sfModelConfig(cwd ?? process.cwd());
  if (config !== null && config.model !== undefined) {
    if (typeof config.model === "string") return { id: config.model, source: "config" };
    if (roleHint !== undefined) {
      const perRole = config.model[roleHint];
      if (perRole !== undefined) return { id: perRole, source: "config" };
    }
  }

  const fallback = roleHint !== undefined ? DEFAULT_MODEL_IDS[roleHint] : undefined;
  return { id: fallback ?? DEFAULT_MODEL_ID, source: "default" };
}

// Returns a configured model for a role (or the shared default when no role
// hint is given). Throws `AiError` (`MODEL_NOT_CONFIGURED`) when the id
// names a provider without a wired `@ai-sdk` adapter. The return type is the
// concrete v4 model adapters produce (never the bare-id string arm of the
// SDK's wider `LanguageModel` union), so callers can read `provider`/
// `modelId` off it directly.
export function getModel(roleHint?: string, cwd?: string): LanguageModelV4 {
  const id = resolveModelId(roleHint, cwd);
  const { provider, modelId } = parseModelId(id);
  const factory = providerFactory(provider);
  if (factory === undefined) {
    throw new AiError(
      "MODEL_NOT_CONFIGURED",
      `no @ai-sdk provider registered for '${provider}' (resolved from '${id}'); ` +
        `known providers: [anthropic, openai]. Set L3SF_MODEL or l3sf.config.json "model" to a "provider/model" id.`,
    );
  }
  return factory(modelId);
}

// Reads the `model` section from the nearest `l3sf.config.json` at or above
// `cwd`. Returns null when no config file (or no usable `model` field) is
// found — resolution then falls through to the next precedence level.
function readL3sfModelConfig(cwd: string): L3sfModelConfig | null {
  let dir = resolvePath(cwd);
  for (let i = 0; i < 16; i += 1) {
    const candidate = join(dir, "l3sf.config.json");
    if (existsSync(candidate)) {
      try {
        const parsed = L3sfModelConfigSchema.parse(
          JSON.parse(readFileSync(candidate, "utf8")),
        );
        if (parsed.model !== undefined) return parsed;
      } catch {
        // Malformed or unreadable — treat as absent and keep walking up so
        // a broken nested config cannot shadow a valid parent one.
      }
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}