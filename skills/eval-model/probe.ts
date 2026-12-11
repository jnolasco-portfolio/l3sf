// Role-parameterized HTTP probe runner for the eval-model tool.
//
// The probes mirror what the L3SF runtime actually sends to an
// OpenAI-compatible endpoint (llama.cpp via Lemonade, etc.), at the wire
// level, so a route is judged on the exact payloads production will send it:
//
//   R_chat         bare round-trip: auth + model id work
//   R_grammar      full role prompt + role tools + forced tool_choice →
//                  structured tool_calls, not text-form
//   R_auto         same payload with tool_choice: auto → first call is a
//                  tool in the role's set, args parse
//   R_args_schema  every emitted call's arguments validates against the
//                  tool's canonical Zod input schema
//   R_loop         driven multi-turn tool phase (stub tool results) until a
//                  terminal, with stall detection (ADR-0026 two-phase shape)
//   R_terminal     parse-phase envelope JSON parses against the role's typed
//                  envelope schema (no tools on the wire, like production)
//   R_quote        triage only: body_quote is a verbatim substring of the
//                  read_file output (the orchestrator guard's exact check)
//   R_latency      N repeats of the tool-phase auto payload → mean/min/max and
//                  read_file rate
//
// Cross-cutting probes (P_cache, P_size_fit, P_concurrent) live here too but
// run once per eval, not per role.
import { TOOL_CATALOG } from "../../lib/engine/seams/tools.ts";
import { z } from "../../lib/zod.ts";

import type { LatencyStats, ProbeResult, RoleProbeRun } from "./schemas.ts";
import type { RoleMeta } from "./roles.ts";
import {
  detectStall,
  extractEnvelopeJson,
  isVerbatimSubstring,
  parseToolCallArgs,
  readSlot,
  structuredToolCalls,
  validateToolCallArgs,
  type ToolCallWire,
} from "./stall.ts";

// ---------------------------------------------------------------------------
// HTTP plumbing (injectable for tests)
// ---------------------------------------------------------------------------

export interface HttpResponse {
  readonly status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type HttpFetch = (url: string, init: RequestInit) => Promise<HttpResponse>;

export const defaultHttpFetch: HttpFetch = (url, init) => fetch(url, init);

export class ProbeHttpError extends Error {
  override readonly name = "ProbeHttpError";
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`HTTP ${status}: ${body}`);
  }
}

// Counters accumulated across the whole eval run (used for the 5xx rate and
// the total-request count in the prerequisites block).
export interface RunStats {
  requests: number;
  fiveXX: number;
}

export interface ProbeEnv {
  readonly baseUrl: string;
  readonly apiKey: string;
  // Wire model id: the provider prefix stripped (see roles.toWireModel). This
  // is exactly the `model` field the OpenAI-compatible endpoint receives.
  readonly model: string;
  readonly httpFetch: HttpFetch;
  readonly requestTimeoutMs: number;
}

export interface ProbeConfig {
  readonly maxPhase1LatencyMs: number;
  readonly minReadFileRate: number;
  readonly maxDStallRepeats: number;
  readonly latencySamples: number;
  readonly maxLoopTurns: number;
  readonly concurrent: boolean;
}

export const DEFAULT_PROBE_CONFIG: ProbeConfig = {
  maxPhase1LatencyMs: 30000,
  minReadFileRate: 0.8,
  maxDStallRepeats: 2,
  latencySamples: 3,
  maxLoopTurns: 12,
  concurrent: false,
};

export interface RoleProbeContext {
  readonly meta: RoleMeta;
  readonly systemPrompt: string;
  readonly prompt: string;
  readonly ticketPath: string;
  readonly ticketBody: string;
}

// ---------------------------------------------------------------------------
// Wire shapes
// ---------------------------------------------------------------------------

export interface WireTool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

type WireMessage = Record<string, unknown>;

interface ChatResponse {
  choices?: readonly (Readonly<{
    message?: Readonly<{
      content?: string | null;
      // Some reasoning models (e.g. Gemma's llama.cpp chat template) emit the
      // chain of thought here and the final answer in `content`. Kept so a
      // liveness probe is not fooled by an empty `content`.
      reasoning_content?: string | null;
      tool_calls?: unknown;
    }>;
    finish_reason?: string | null;
  }>)[];
}

function asChatResponse(data: unknown): ChatResponse | null {
  if (typeof data !== "object" || data === null) return null;
  const obj = data as Record<string, unknown>;
  if (!Array.isArray(obj.choices) || obj.choices.length === 0) return null;
  return data as ChatResponse;
}

function firstMessage(data: unknown): {
  content?: string | null;
  reasoning_content?: string | null;
  tool_calls?: unknown;
} {
  const response = asChatResponse(data);
  const choice = response?.choices?.[0];
  return choice?.message ?? {};
}

function firstMessageContent(data: unknown): string {
  const content = firstMessage(data).content;
  return typeof content === "string" ? content : "";
}

function result(
  id: string,
  status: ProbeResult["status"],
  detail: string | undefined,
  startMs: number,
): ProbeResult {
  return {
    id,
    status,
    ...(detail !== undefined ? { detail } : {}),
    durationMs: Date.now() - startMs,
  };
}

function describeError(err: unknown): string {
  if (err instanceof ProbeHttpError) return `HTTP ${err.status}: ${err.body}`;
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return String(err);
}

async function requestJson(
  env: ProbeEnv,
  stats: RunStats,
  path: string,
  body: unknown,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.requestTimeoutMs);
  stats.requests += 1;
  try {
    const res = await env.httpFetch(`${env.baseUrl}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${env.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    if (res.status >= 400) {
      if (res.status >= 500) stats.fiveXX += 1;
      throw new ProbeHttpError(res.status, text.slice(0, 800));
    }
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

async function getJson(env: ProbeEnv, path: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.requestTimeoutMs);
  try {
    const res = await env.httpFetch(`${env.baseUrl}${path}`, {
      method: "GET",
      headers: { authorization: `Bearer ${env.apiKey}` },
      signal: controller.signal,
    });
    const text = await res.text();
    if (res.status >= 400) throw new ProbeHttpError(res.status, text.slice(0, 800));
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

// Builds the wire tool list for a role from the canonical catalog, converting
// each tool's Zod input schema to JSON Schema (rewarding the exact shape the
// AI SDK's `tool()` wrapper produces). The `$schema` meta-key is stripped —
// llama.cpp's grammar compiler rejects it.
export function wireTools(meta: RoleMeta): {
  wire: WireTool[];
  inputSchemas: Map<string, z.ZodTypeAny>;
} {
  const wire: WireTool[] = [];
  const inputSchemas = new Map<string, z.ZodTypeAny>();
  for (const name of meta.tools) {
    const def = TOOL_CATALOG[name];
    if (def === undefined) {
      throw new Error(`eval-model: tool '${name}' is not in TOOL_CATALOG`);
    }
    inputSchemas.set(name, def.inputSchema);
    const parameters = z.toJSONSchema(def.inputSchema) as Record<string, unknown>;
    delete parameters["$schema"];
    wire.push({
      type: "function",
      function: {
        name,
        description: def.description,
        parameters,
      },
    });
  }
  return { wire, inputSchemas };
}

// ---------------------------------------------------------------------------
// Stub tool results (in-memory replacements for the seam executes)
// ---------------------------------------------------------------------------

function stubToolResult(name: string, argsJson: string, ctx: RoleProbeContext): string {
  let args: Record<string, unknown>;
  try {
    const parsed = JSON.parse(argsJson) as unknown;
    args = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    args = {};
  }
  switch (name) {
    case "read_file": {
      const path = typeof args["path"] === "string" ? args["path"] : "";
      return path === ctx.ticketPath ? ctx.ticketBody : `file not found: ${path}`;
    }
    case "write_todo":
      return JSON.stringify({ ok: true, applied: args });
    case "search_files":
      return JSON.stringify({ matches: [] });
    case "search_content":
      return JSON.stringify({ matches: [] });
    case "run_tests":
      return JSON.stringify({ ok: true, exit_code: 0 });
    case "run_typecheck":
      return JSON.stringify({ ok: true });
    case "inspect_git_diff":
      return JSON.stringify({ diff: "diff --git a/a.ts b/a.ts\n+export const x = 1;" });
    case "create_commit":
      return JSON.stringify({ sha: "deadbeef00000000000000000000000000000000" });
    case "apply_patch":
      return JSON.stringify({ ok: true, patch: args["patch"] ?? "" });
    case "read_artifact":
      return JSON.stringify({ id: "art-1", content: ctx.ticketBody });
    case "list_artifacts":
      return JSON.stringify({ records: [] });
    case "skill_run":
      return JSON.stringify({ ok: true });
    case "context7_query":
      return JSON.stringify({ id: "ctx-1", version: "1.0", api_surface: null });
    case "web_search":
      return JSON.stringify({ results: [] });
    default:
      return "ok";
  }
}

// ---------------------------------------------------------------------------
// Per-role probes
// ---------------------------------------------------------------------------

// R_chat — bare round-trip; proves auth + model id resolve before anything
// heavier is attempted.
export async function probeChat(
  env: ProbeEnv,
  stats: RunStats,
): Promise<ProbeResult> {
  const t0 = Date.now();
  try {
    const data = await requestJson(env, stats, "/chat/completions", {
      model: env.model,
      messages: [{ role: "user", content: "Reply with exactly one word: pong." }],
      temperature: 0,
      // Headroom for reasoning models: the chain of thought can consume the
      // budget before the final `content` is emitted.
      max_tokens: 256,
    });
    const response = asChatResponse(data);
    if (response === null) {
      return result("R_chat", "fail", "no completion choices in response", t0);
    }
    const choice = response.choices?.[0];
    const message = choice?.message ?? {};
    const content = typeof message.content === "string" ? message.content : "";
    const reasoning = typeof message.reasoning_content === "string" ? message.reasoning_content : "";
    const finish = typeof choice?.finish_reason === "string" ? choice.finish_reason : "";
    // Liveness, not quality: any of a final answer, a reasoning trace, or a
    // finish reason proves the round-trip reached a live model.
    const live = content.trim().length > 0 || reasoning.trim().length > 0 || finish.length > 0;
    return live
      ? result("R_chat", "pass", undefined, t0)
      : result("R_chat", "fail", "empty response content", t0);
  } catch (err) {
    return result("R_chat", "fail", describeError(err), t0);
  }
}

// R_grammar — full role prompt + role tools with tool_choice forced to the
// role's precondition tool. Catches routes that degrade to text-form tool
// invocations (e.g. the Qwen UD-IQ4_XS quantization): when the model cannot
// emit structured tool_calls under forcing, it cannot serve the runtime.
export async function probeGrammar(
  env: ProbeEnv,
  stats: RunStats,
  ctx: RoleProbeContext,
): Promise<{ result: ProbeResult; calls: readonly ToolCallWire[] }> {
  const { wire } = wireTools(ctx.meta);
  const t0 = Date.now();
  try {
    const data = await requestJson(env, stats, "/chat/completions", {
      model: env.model,
      messages: [
        { role: "system", content: ctx.systemPrompt },
        { role: "user", content: ctx.prompt },
      ],
      tools: wire,
      tool_choice: { type: "function", function: { name: ctx.meta.forcedTool } },
      temperature: 0.2,
      // No max_tokens: production sets none, so the server default applies.
    });
    const message = firstMessage(data);
    const calls = structuredToolCalls(message);
    if (calls === null) {
      return {
        result: result(
          "R_grammar",
          "fail",
          "no structured tool_calls (text-form tool invocation or prose)",
          t0,
        ),
        calls: [],
      };
    }
    const first = calls[0]!;
    if (first.function.name !== ctx.meta.forcedTool) {
      return {
        result: result(
          "R_grammar",
          "fail",
          `forced '${ctx.meta.forcedTool}' but model called '${first.function.name}'`,
          t0,
        ),
        calls,
      };
    }
    try {
      parseToolCallArgs(first);
    } catch {
      return {
        result: result(
          "R_grammar",
          "fail",
          `tool args did not parse as JSON: ${first.function.arguments.slice(0, 120)}`,
          t0,
        ),
        calls,
      };
    }
    return { result: result("R_grammar", "pass", undefined, t0), calls };
  } catch (err) {
    return { result: result("R_grammar", "fail", describeError(err), t0), calls: [] };
  }
}

// R_auto — same payload with tool_choice: auto. The model must choose a tool
// from the role's own set and keep its arguments parseable.
export async function probeAuto(
  env: ProbeEnv,
  stats: RunStats,
  ctx: RoleProbeContext,
): Promise<{ result: ProbeResult; calls: readonly ToolCallWire[] }> {
  const { wire } = wireTools(ctx.meta);
  const t0 = Date.now();
  try {
    const data = await requestJson(env, stats, "/chat/completions", {
      model: env.model,
      messages: [
        { role: "system", content: ctx.systemPrompt },
        { role: "user", content: ctx.prompt },
      ],
      tools: wire,
      tool_choice: "auto",
      temperature: 0.2,
      // No max_tokens: production sets none, so the server default applies.
    });
    const message = firstMessage(data);
    const calls = structuredToolCalls(message);
    if (calls === null) {
      return {
        result: result(
          "R_auto",
          "fail",
          "no structured tool_calls (model answered in prose / text-form)",
          t0,
        ),
        calls: [],
      };
    }
    const allowed = new Set<string>(ctx.meta.tools);
    for (const call of calls) {
      if (!allowed.has(call.function.name)) {
        return {
          result: result(
            "R_auto",
            "fail",
            `called '${call.function.name}' which is not in the role's tool set`,
            t0,
          ),
          calls,
        };
      }
      try {
        parseToolCallArgs(call);
      } catch {
        return {
          result: result(
            "R_auto",
            "fail",
            `tool args did not parse as JSON: ${call.function.arguments.slice(0, 120)}`,
            t0,
          ),
          calls,
        };
      }
    }
    return { result: result("R_auto", "pass", undefined, t0), calls };
  } catch (err) {
    return { result: result("R_auto", "fail", describeError(err), t0), calls: [] };
  }
}

// R_loop + R_terminal (+ R_quote for triage) — the ADR-0026 two-phase shape.
// The tool phase drives the loop with stub tool results until the model stops
// calling tools (or stalls / exhausts its turn budget); the parse phase asks for the
// typed envelope with no tools on the wire and parses it against the role's
// envelope schema. The corrective-retry net the runtime has for parse-phase
// failures is NOT applied here — the probe reports the raw result.
export async function probeLoop(
  env: ProbeEnv,
  stats: RunStats,
  ctx: RoleProbeContext,
  config: ProbeConfig,
): Promise<ProbeResult[]> {
  const { wire } = wireTools(ctx.meta);
  const messages: WireMessage[] = [
    { role: "system", content: ctx.systemPrompt },
    { role: "user", content: ctx.prompt },
  ];
  const allCalls: Array<{ name: string; args: string }> = [];

  let t0 = Date.now();
  let loopResult: ProbeResult;
  let stalled = false;
  let terminated = false;

  for (let turn = 0; turn < config.maxLoopTurns; turn += 1) {
    try {
      const data = await requestJson(env, stats, "/chat/completions", {
        model: env.model,
        messages,
        tools: wire,
        tool_choice: "auto",
        temperature: 0.2,
        // No max_tokens: production's ToolLoopAgent sets none.
      });
      const message = firstMessage(data);
      const calls = structuredToolCalls(message);
      if (calls === null) {
        terminated = true;
        break;
      }
      messages.push({ role: "assistant", content: message.content ?? "", tool_calls: message.tool_calls });
      for (const call of calls) {
        let args: string;
        try {
          args = JSON.stringify(JSON.parse(call.function.arguments) as unknown);
        } catch {
          args = call.function.arguments;
        }
        allCalls.push({ name: call.function.name, args });
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: stubToolResult(call.function.name, call.function.arguments, ctx),
        });
      }
      if (detectStall(allCalls, config.maxDStallRepeats)) {
        stalled = true;
        break;
      }
    } catch (err) {
      loopResult = result("R_loop", "fail", describeError(err), t0);
      return [
        loopResult,
        { id: "R_terminal", status: "skip", detail: "loop failed before a terminal" },
      ];
    }
  }

  if (stalled) {
    loopResult = result(
      "R_loop",
      "fail",
      `stalled: same (tool, args) repeated ${config.maxDStallRepeats}+ consecutive turns; a runtime loop would hang`,
      t0,
    );
    return [
      loopResult,
      { id: "R_terminal", status: "skip", detail: "loop stalled before a terminal" },
    ];
  }
  if (!terminated) {
    loopResult = result(
      "R_loop",
      "fail",
      `never reached a terminal within ${config.maxLoopTurns} turns`,
      t0,
    );
    return [
      loopResult,
      { id: "R_terminal", status: "skip", detail: "loop never terminated" },
    ];
  }
  loopResult = result("R_loop", "pass", "reached a terminal (no further tool calls)", t0);

  const envelope = await probeEnvelope(env, stats, ctx, messages);
  const out: ProbeResult[] = [loopResult, envelope.result];
  if (ctx.meta.quoteSlot !== null) {
    out.push(probeQuote(ctx, envelope.parsed));
  }
  return out;
}

// Parse phase: schema-only turn. `response_format` json_schema when the server
// accepts it; plain-text extraction as the fallback (some servers cannot
// compile the envelope grammar — the 400 is a server characteristic, not a
// model verdict, so a fallback still measures the model's emission).
async function probeEnvelope(
  env: ProbeEnv,
  stats: RunStats,
  ctx: RoleProbeContext,
  phase1Messages: readonly WireMessage[],
): Promise<{ result: ProbeResult; parsed: unknown | null }> {
  const finalize =
    "Return your final typed envelope as a single JSON object that satisfies " +
    "the required schema. No prose, no markdown, no code fences.";
  const messages: WireMessage[] = [
    { role: "system", content: ctx.systemPrompt },
    ...phase1Messages.slice(1),
    { role: "user", content: finalize },
  ];

  let jsonSchema: Record<string, unknown> | null = null;
  try {
    jsonSchema = z.toJSONSchema(ctx.meta.envelopeSchema) as Record<string, unknown>;
    delete jsonSchema["$schema"];
  } catch {
    // Schema not expressible as json_schema on this wire; fall through.
  }

  const t0 = Date.now();
  const send = (withFormat: boolean): Promise<unknown> =>
    requestJson(env, stats, "/chat/completions", {
      model: env.model,
      messages,
      temperature: 0.2,
      // No max_tokens: production's Output.object sets none, so a
      // reasoning model that spends its budget on a chain of thought
      // before the envelope is not falsely cut off.
      ...(withFormat && jsonSchema !== null
        ? {
            response_format: {
              type: "json_schema",
              json_schema: {
                name: `l3sf_${ctx.meta.role}_envelope`,
                schema: jsonSchema,
              },
            },
          }
        : {}),
    });

  try {
    let data: unknown;
    try {
      data = await send(true);
    } catch (err) {
      if (err instanceof ProbeHttpError && err.status === 400 && jsonSchema !== null) {
        data = await send(false);
      } else {
        throw err;
      }
    }
    const content = firstMessageContent(data);
    if (content.trim().length === 0) {
      return { result: result("R_terminal", "fail", "parse-phase response had no content", t0), parsed: null };
    }
    let parsed: unknown;
    try {
      parsed = extractEnvelopeJson(content);
    } catch (err) {
      return { result: result("R_terminal", "fail", describeError(err), t0), parsed: null };
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {
        result: result("R_terminal", "fail", "parse-phase output was not a JSON object", t0),
        parsed: null,
      };
    }
    const check = ctx.meta.envelopeSchema.safeParse(parsed);
    if (!check.success) {
      const issue = check.error.issues[0];
      const where =
        issue !== undefined ? `${issue.path.join(".")}: ${issue.message}` : "schema mismatch";
      return {
        result: result(
          "R_terminal",
          "fail",
          `envelope does not satisfy the ${ctx.meta.role} schema (${where})`,
          t0,
        ),
        parsed: null,
      };
    }
    return {
      result: result("R_terminal", "pass", `envelope parsed against the ${ctx.meta.role} schema`, t0),
      parsed,
    };
  } catch (err) {
    return { result: result("R_terminal", "fail", describeError(err), t0), parsed: null };
  }
}

// R_quote — triage only. Mirrors the orchestrator's body_quote guard: the
// quote must be ≥ 16 chars and a verbatim substring of the read_file output
// under whitespace normalization. A hallucinated quote fails here exactly as
// it fails the dispatch.
function probeQuote(ctx: RoleProbeContext, parsed: unknown | null): ProbeResult {
  const t0 = Date.now();
  if (parsed === null) {
    return result(
      "R_quote",
      "fail",
      "envelope did not parse; body_quote could not be verified",
      t0,
    );
  }
  if (ctx.meta.quoteSlot === null) {
    return result("R_quote", "skip", `no quote slot for role '${ctx.meta.role}'`, t0);
  }
  const quote = readSlot(parsed, ctx.meta.quoteSlot);
  if (quote === undefined) {
    return result("R_quote", "fail", `envelope missing '${ctx.meta.quoteSlot}'`, t0);
  }
  if (quote.length < 16) {
    return result("R_quote", "fail", "body_quote shorter than the 16-char minimum", t0);
  }
  if (!isVerbatimSubstring(quote, ctx.ticketBody)) {
    return result(
      "R_quote",
      "fail",
      "body_quote is not a verbatim substring of the ticket body (hallucinated)",
      t0,
    );
  }
  return result("R_quote", "pass", "verbatim substring of the read_file output", t0);
}

// R_latency — N repeats of the exact tool-phase auto payload. Reports
// mean/min/max wall-clock and the read_file-call rate (the share of requests
// whose first structured call was read_file, mirroring the 96bc207
// assessment's reliability metric).
export async function probeLatency(
  env: ProbeEnv,
  stats: RunStats,
  ctx: RoleProbeContext,
  config: ProbeConfig,
): Promise<{ result: ProbeResult; latency: LatencyStats }> {
  const { wire } = wireTools(ctx.meta);
  const samples: number[] = [];
  let readHits = 0;
  for (let i = 0; i < config.latencySamples; i += 1) {
    const t0 = Date.now();
    try {
      const data = await requestJson(env, stats, "/chat/completions", {
        model: env.model,
        messages: [
          { role: "system", content: ctx.systemPrompt },
          { role: "user", content: ctx.prompt },
        ],
        tools: wire,
        tool_choice: "auto",
        temperature: 0.2,
        // No max_tokens: mirrors the tool-phase production payload.
      });
      const calls = structuredToolCalls(firstMessage(data)) ?? [];
      if (calls.some((c) => c.function.name === "read_file")) readHits += 1;
    } catch {
      // a failed request counts as a miss; latency is still measured
    }
    samples.push(Date.now() - t0);
    if (i < config.latencySamples - 1) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  const latency: LatencyStats = {
    samples: samples.length,
    meanMs: meanOf(samples),
    minMs: Math.min(...samples),
    maxMs: Math.max(...samples),
  };
  const rate = readHits / samples.length;
  const overLatency = latency.meanMs > config.maxPhase1LatencyMs;
  const underRate = rate < config.minReadFileRate;
  const detail =
    `read_file rate ${readHits}/${samples.length} ` +
    `(min ${config.minReadFileRate.toFixed(2)}), ` +
    `mean ${latency.meanMs.toFixed(0)}ms (budget ${config.maxPhase1LatencyMs}ms)`;
  const status = overLatency || underRate ? "warn" : "pass";
  return {
    result: { id: "R_latency", status, detail, durationMs: Math.round(latency.meanMs) },
    latency,
  };
}

function meanOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

// Aggregates every per-role probe into the role's raw run record.
export async function runRoleProbes(
  ctx: RoleProbeContext,
  env: ProbeEnv,
  stats: RunStats,
  config: ProbeConfig,
): Promise<RoleProbeRun> {
  const results: ProbeResult[] = [];

  results.push(await probeChat(env, stats));

  const grammar = await probeGrammar(env, stats, ctx);
  const auto = await probeAuto(env, stats, ctx);
  results.push(grammar.result, auto.result);

  const { inputSchemas } = wireTools(ctx.meta);
  const emitted = [...grammar.calls, ...auto.calls];
  const bad = validateToolCallArgs(emitted, inputSchemas);
  results.push(
    bad.length > 0
      ? {
          id: "R_args_schema",
          status: "fail",
          detail:
            `${bad.length}/${emitted.length} tool call(s) failed the tool's Zod input schema ` +
            `(e.g. ${bad[0]!.function.name}: ${bad[0]!.function.arguments.slice(0, 120)})`,
        }
      : {
          id: "R_args_schema",
          status: "pass",
          detail: `${emitted.length} tool call(s) validated against the canonical input schemas`,
        },
  );

  results.push(...(await probeLoop(env, stats, ctx, config)));

  const latency = await probeLatency(env, stats, ctx, config);
  results.push(latency.result);

  return { role: ctx.meta.role, results, phase1LatencyMs: latency.latency };
}

// ---------------------------------------------------------------------------
// Cross-cutting probes (run once per eval, not per role)
// ---------------------------------------------------------------------------

// P_cache — runs the tool-phase payload twice and checks the second response
// reports cached prompt tokens. Informational; some servers never report it.
export async function probePromptCache(
  env: ProbeEnv,
  stats: RunStats,
  ctx: RoleProbeContext,
): Promise<ProbeResult> {
  const { wire } = wireTools(ctx.meta);
  const body = {
    model: env.model,
    messages: [
      { role: "system", content: ctx.systemPrompt },
      { role: "user", content: ctx.prompt },
    ],
    tools: wire,
    tool_choice: "auto",
    temperature: 0.2,
    max_tokens: 2048,
  };
  const t0 = Date.now();
  try {
    await requestJson(env, stats, "/chat/completions", body);
    const second = (await requestJson(env, stats, "/chat/completions", body)) as
      | { usage?: { prompt_tokens_cached?: number; prompt_tokens_details?: { cached_tokens?: number } } }
      | undefined;
    const cached =
      (second?.usage?.prompt_tokens_cached ?? 0) +
      (second?.usage?.prompt_tokens_details?.cached_tokens ?? 0);
    return cached > 0
      ? result("P_cache", "pass", `second request reported ${cached} cached prompt tokens`, t0)
      : result(
          "P_cache",
          "warn",
          "server did not report cached prompt tokens on the repeated request (informational)",
          t0,
        );
  } catch (err) {
    return result("P_cache", "warn", `could not measure: ${describeError(err)}`, t0);
  }
}

// P_size_fit — model file size (from the models endpoint) vs VRAM (env
// L3SF_EVAL_VRAM_GB). Informational: an oversized model still runs CPU-bound,
// it is just slower (all the assessed routes were).
//
// Unit handling: Lemonade/llama.cpp report `size` in GiB (a 6.8 GiB model
// reads as `size: 6.8`); OpenAI-style servers report bytes. Small values are
// treated as GiB, implausibly large ones as bytes.
export async function probeSizeFit(
  env: ProbeEnv,
): Promise<{ result: ProbeResult; modelSizeBytes: number | null; vramBytes: number | null }> {
  const t0 = Date.now();
  // `env.model` is already the provider-stripped wire id (see toWireModel),
  // so it matches the models-endpoint entry id directly. baseUrl carries the
  // `/v1` prefix, so the path is `/models` (not `/v1/models`).
  const wanted = env.model;
  let modelSizeBytes: number | null = null;
  let sizeNote = "";
  try {
    const data = (await getJson(env, "/models")) as
      | { data?: readonly ({ id?: string; size?: number } | undefined)[] }
      | undefined;
    const entries = data?.data ?? [];
    const match =
      entries.find((entry) => entry?.id === wanted) ??
      entries.find((entry) => typeof entry?.id === "string" && entry.id.includes(wanted));
    if (match !== undefined && typeof match.size === "number") {
      modelSizeBytes = match.size < 65536 ? match.size * 1024 ** 3 : match.size;
      sizeNote = match.size < 65536 ? `${match.size} GiB` : `${match.size} B`;
    } else {
      sizeNote = `model '${wanted}' not listed in the models endpoint`;
    }
  } catch (err) {
    return {
      result: result(
        "P_size_fit",
        "warn",
        `could not read the models endpoint: ${describeError(err)}; size check skipped`,
        t0,
      ),
      modelSizeBytes: null,
      vramBytes: null,
    };
  }

  const vramGb = Number.parseFloat(process.env["L3SF_EVAL_VRAM_GB"] ?? "");
  const vramBytes = Number.isFinite(vramGb) && vramGb > 0 ? vramGb * 1024 ** 3 : null;

  if (modelSizeBytes === null || vramBytes === null) {
    return {
      result: result(
        "P_size_fit",
        "warn",
        modelSizeBytes === null
          ? `${sizeNote}; set L3SF_EVAL_VRAM_GB to compare against VRAM`
          : `model ${(modelSizeBytes / 1024 ** 3).toFixed(2)} GiB; VRAM unknown (set L3SF_EVAL_VRAM_GB)`,
        t0,
      ),
      modelSizeBytes,
      vramBytes,
    };
  }
  const over = modelSizeBytes > vramBytes;
  return {
    result: result(
      "P_size_fit",
      over ? "warn" : "pass",
      `model ${(modelSizeBytes / 1024 ** 3).toFixed(2)} GiB vs ${(vramBytes / 1024 ** 3).toFixed(2)} GiB VRAM`,
      t0,
    ),
    modelSizeBytes,
    vramBytes,
  };
}

// P_concurrent — N parallel bare chat calls. Surfaces rate-limit / 5xx /
// hang behavior serial probing hides. Opt-in (--concurrent).
export async function probeConcurrent(
  env: ProbeEnv,
  stats: RunStats,
  parallel: number,
): Promise<ProbeResult> {
  const t0 = Date.now();
  const runOne = async (): Promise<void> => {
    await requestJson(env, stats, "/chat/completions", {
      model: env.model,
      messages: [{ role: "user", content: "Reply with exactly one word: pong." }],
      temperature: 0,
      max_tokens: 32,
    });
  };
  const outcomes = await Promise.allSettled(
    Array.from({ length: parallel }, () => runOne()),
  );
  const failed = outcomes.filter((o) => o.status === "rejected").length;
  return failed === 0
    ? result("P_concurrent", "pass", `${parallel} parallel requests all succeeded`, t0)
    : result(
        "P_concurrent",
        "fail",
        `${failed}/${parallel} parallel requests failed — rate limits or 5xx under load`,
        t0,
      );
}