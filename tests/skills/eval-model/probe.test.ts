// Probe tests with a stubbed HTTP layer (no live model). Each probe is driven
// through the same code path production uses (`runRoleProbes`), so the tests
// pin the wire-shape expectations the plan defined: structured vs text-form
// tool calls, argument-schema validation, loop stalls, parse-phase envelope
// parsing, and the triage verbatim-quote check.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_PROBE_CONFIG,
  ProbeHttpError,
  probeAuto,
  probeChat,
  probeGrammar,
  probeLatency,
  probeSizeFit,
  runRoleProbes,
  type HttpFetch,
  type HttpResponse,
  type ProbeConfig,
  type ProbeEnv,
  type RoleProbeContext,
} from "../../../skills/eval-model/probe.ts";
import {
  DEFAULT_TICKET_BODY,
  ROLE_META,
  buildProbePrompt,
  probeTicketPath,
  readRolePrompt,
} from "../../../skills/eval-model/roles.ts";
import type { RoleName } from "../../../skills/eval-model/schemas.ts";
import {
  detectStall,
  extractEnvelopeJson,
  isVerbatimSubstring,
  validateToolCallArgs,
} from "../../../skills/eval-model/stall.ts";
import { z } from "../../../lib/zod.ts";

const TICKET = probeTicketPath(undefined);

// A config that runs one latency sample so probe tests stay fast.
const FAST: ProbeConfig = { ...DEFAULT_PROBE_CONFIG, latencySamples: 1 };

function respond(status: number, body: unknown): HttpResponse {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    status,
    text: async () => text,
    json: async () => (typeof body === "string" ? (JSON.parse(body) as unknown) : body),
  };
}

function chatResponse(input: {
  content?: string;
  reasoning?: string;
  finishReason?: string;
  toolCalls?: readonly { id: string; name: string; args: string }[];
}): HttpResponse {
  const toolCalls = input.toolCalls?.map((call) => ({
    id: call.id,
    type: "function",
    function: { name: call.name, arguments: call.args },
  }));
  const message: Record<string, unknown> = {
    content: input.content ?? "",
    ...(input.reasoning !== undefined ? { reasoning_content: input.reasoning } : {}),
    ...(toolCalls !== undefined ? { tool_calls: toolCalls } : {}),
  };
  return respond(200, {
    choices: [{ message, ...(input.finishReason !== undefined ? { finish_reason: input.finishReason } : {}) }],
  });
}

function envWith(httpFetch: HttpFetch): ProbeEnv {
  return {
    baseUrl: "http://test.local/v1",
    apiKey: "test-key",
    // Wire id: the provider prefix is stripped by the caller (toWireModel).
    model: "test-model",
    httpFetch,
    requestTimeoutMs: 5000,
  };
}

function ctxFor(role: RoleName): RoleProbeContext {
  return {
    meta: ROLE_META[role],
    systemPrompt: readRolePrompt(role),
    prompt: buildProbePrompt(role, TICKET),
    ticketPath: TICKET,
    ticketBody: DEFAULT_TICKET_BODY,
  };
}

const TRIAGE_ENVELOPE = {
  kind: "triage",
  operation_id: "op-1",
  ticket_id: "01-add-a-greeting",
  agent: "l3sf-triage",
  status: "succeeded",
  proposed_state: "ready-to-spec",
  current_state_observed: "needs-triage",
  reason: "the request is unambiguous",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2026-10-10T00:00:00.000Z",
  triage_analysis: {
    classification: {
      work_type: "feature",
      urgency: "medium",
      impact: "low",
      dependencies: [],
      risks: [],
    },
    duplicate_analysis: {
      is_duplicate: false,
      candidate_ticket_ids: [],
      similarity_reason: "no other ticket covers a greeting endpoint",
      recommended_action: "continue_investigation",
    },
    body_quote: "Return a canned greeting from GET /greeting.",
  },
};

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

test("detectStall flags repeated identical consecutive calls", () => {
  assert.equal(detectStall([{ name: "read_file", args: "{}" }], 2), false);
  assert.equal(
    detectStall(
      [
        { name: "read_file", args: "{}" },
        { name: "read_file", args: "{}" },
      ],
      2,
    ),
    true,
  );
  assert.equal(
    detectStall(
      [
        { name: "read_file", args: "{}" },
        { name: "read_file", args: '{"path":"x"}' },
      ],
      2,
    ),
    false,
  );
});

test("isVerbatimSubstring normalizes whitespace but rejects paraphrases", () => {
  assert.equal(
    isVerbatimSubstring("Return a canned greeting from GET /greeting.", DEFAULT_TICKET_BODY),
    true,
  );
  assert.equal(
    isVerbatimSubstring("Return a   canned greeting\nfrom GET /greeting.", DEFAULT_TICKET_BODY),
    true,
  );
  assert.equal(isVerbatimSubstring("Return a friendly greeting", DEFAULT_TICKET_BODY), false);
  assert.equal(isVerbatimSubstring("", DEFAULT_TICKET_BODY), false);
});

test("extractEnvelopeJson strips fences and slices the object", () => {
  assert.deepEqual(extractEnvelopeJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractEnvelopeJson('prose before {"b":2} prose after'), { b: 2 });
  assert.throws(() => extractEnvelopeJson("no object here"), /no JSON object/);
});

test("validateToolCallArgs rejects arguments that fail the tool's Zod schema", () => {
  const schemas = new Map<string, z.ZodTypeAny>([
    ["read_file", z.object({ path: z.string().min(1) })],
  ]);
  const good = [
    { id: "1", type: "function" as const, function: { name: "read_file", arguments: '{"path":"/x"}' } },
  ];
  const bad = [
    { id: "2", type: "function" as const, function: { name: "read_file", arguments: '{"path":42}' } },
  ];
  assert.equal(validateToolCallArgs(good, schemas).length, 0);
  assert.equal(validateToolCallArgs(bad, schemas).length, 1);
});

// ---------------------------------------------------------------------------
// Individual probes
// ---------------------------------------------------------------------------

test("probeChat passes on a bare round-trip and fails on 5xx", async () => {
  const ok = await probeChat(envWith(async () => chatResponse({ content: "pong" })), {
    requests: 0,
    fiveXX: 0,
  });
  assert.equal(ok.status, "pass");

  const stats = { requests: 0, fiveXX: 0 };
  const bad = await probeChat(envWith(async () => respond(500, "boom")), stats);
  assert.equal(bad.status, "fail");
  assert.equal(stats.fiveXX, 1);
});

test("probeChat treats a reasoning-only reply as live (content empty)", async () => {
  // Reasoning models can exhaust a small budget in reasoning_content and leave
  // content empty; the round-trip is still live, so R_chat must pass.
  const reasoningOnly = await probeChat(
    envWith(async () => chatResponse({ reasoning: "The user wants one word.", finishReason: "length" })),
    { requests: 0, fiveXX: 0 },
  );
  assert.equal(reasoningOnly.status, "pass");

  const trulyEmpty = await probeChat(
    envWith(async () => chatResponse({})),
    { requests: 0, fiveXX: 0 },
  );
  assert.equal(trulyEmpty.status, "fail");
});

test("probeGrammar passes on structured calls and fails on text-form", async () => {
  const ok = await probeGrammar(
    envWith(async () =>
      chatResponse({ toolCalls: [{ id: "c1", name: "read_file", args: `{"path":"${TICKET}"}` }] }),
    ),
    { requests: 0, fiveXX: 0 },
    ctxFor("triage"),
  );
  assert.equal(ok.result.status, "pass");
  assert.equal(ok.calls.length, 1);

  const textForm = await probeGrammar(
    envWith(async () => chatResponse({ content: "I will call read_file on the ticket." })),
    { requests: 0, fiveXX: 0 },
    ctxFor("triage"),
  );
  assert.equal(textForm.result.status, "fail");
  assert.match(textForm.result.detail ?? "", /text-form|structured/);
});

test("probeAuto fails when the model names a tool outside the role's set", async () => {
  const result = await probeAuto(
    envWith(async () =>
      chatResponse({ toolCalls: [{ id: "c1", name: "create_commit", args: "{}" }] }),
    ),
    { requests: 0, fiveXX: 0 },
    ctxFor("triage"),
  );
  assert.equal(result.result.status, "fail");
  assert.match(result.result.detail ?? "", /not in the role's tool set/);
});

test("probeLatency reports the read_file rate", async () => {
  let call = 0;
  const fetchImpl: HttpFetch = async () => {
    call += 1;
    return call === 1
      ? chatResponse({ toolCalls: [{ id: "c", name: "read_file", args: `{"path":"${TICKET}"}` }] })
      : chatResponse({ content: "thinking out loud" });
  };
  const { result, latency } = await probeLatency(
    envWith(fetchImpl),
    { requests: 0, fiveXX: 0 },
    ctxFor("triage"),
    { ...FAST, latencySamples: 2, minReadFileRate: 0.5 },
  );
  assert.equal(latency.samples, 2);
  assert.equal(result.status, "pass");
  assert.match(result.detail ?? "", /read_file rate 1\/2/);
});

test("probeSizeFit reads the models endpoint under the /v1 base and flags over-VRAM", async () => {
  // Regression: baseUrl already carries `/v1`, so the path must be `/models`
  // (not `/v1/models`, which would 404 as `/v1/v1/models`).
  const seenUrls: string[] = [];
  const fetchImpl: HttpFetch = async (url) => {
    seenUrls.push(url);
    return respond(200, {
      data: [
        { id: "other-model", size: 1.0 },
        { id: "test-model", size: 7.83 },
      ],
    });
  };
  const prev = process.env["L3SF_EVAL_VRAM_GB"];
  process.env["L3SF_EVAL_VRAM_GB"] = "4";
  try {
    const { result, modelSizeBytes, vramBytes } = await probeSizeFit(envWith(fetchImpl));
    assert.deepEqual(seenUrls, ["http://test.local/v1/models"]);
    assert.equal(result.status, "warn"); // 7.83 GiB > 4 GiB
    assert.equal(modelSizeBytes, 7.83 * 1024 ** 3);
    assert.equal(vramBytes, 4 * 1024 ** 3);
    assert.match(result.detail ?? "", /7\.83 GiB vs 4\.00 GiB/);
  } finally {
    if (prev === undefined) delete process.env["L3SF_EVAL_VRAM_GB"];
    else process.env["L3SF_EVAL_VRAM_GB"] = prev;
  }
});

test("probeSizeFit passes when the model fits in VRAM", async () => {
  const fetchImpl: HttpFetch = async () =>
    respond(200, { data: [{ id: "test-model", size: 2.0 }] });
  const prev = process.env["L3SF_EVAL_VRAM_GB"];
  process.env["L3SF_EVAL_VRAM_GB"] = "4";
  try {
    const { result } = await probeSizeFit(envWith(fetchImpl));
    assert.equal(result.status, "pass");
  } finally {
    if (prev === undefined) delete process.env["L3SF_EVAL_VRAM_GB"];
    else process.env["L3SF_EVAL_VRAM_GB"] = prev;
  }
});

// ---------------------------------------------------------------------------
// Full runRoleProbes integration
// ---------------------------------------------------------------------------

test("runRoleProbes passes end-to-end against a compliant scripted route", async () => {
  const fetchImpl: HttpFetch = async (_url, init) => {
    const body = JSON.parse(String(init.body)) as {
      messages?: readonly { role?: string; content?: string }[];
      tools?: unknown;
    };
    const messages = body.messages ?? [];
    const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
    if (!hasTools) {
      // P_chat is a single user turn; anything else here is the parse phase.
      if (messages.length === 1) return chatResponse({ content: "pong" });
      return chatResponse({ content: JSON.stringify(TRIAGE_ENVELOPE) });
    }
    // Loop continuation (system + user + assistant + tool) terminates.
    if (messages.length > 2) return chatResponse({ content: "done" });
    return chatResponse({ toolCalls: [{ id: "c1", name: "read_file", args: `{"path":"${TICKET}"}` }] });
  };

  const run = await runRoleProbes(ctxFor("triage"), envWith(fetchImpl), { requests: 0, fiveXX: 0 }, FAST);
  const byId = new Map(run.results.map((r) => [r.id, r.status]));
  for (const id of [
    "R_chat",
    "R_grammar",
    "R_auto",
    "R_args_schema",
    "R_loop",
    "R_terminal",
    "R_quote",
    "R_latency",
  ]) {
    assert.equal(byId.get(id), "pass", `${id} should pass (${JSON.stringify(byId.get(id))})`);
  }
  assert.ok(run.phase1LatencyMs !== null);
});

test("production-shaped probes omit max_tokens; the parse phase sets response_format and the tool phase does not", async () => {
  // Fidelity: production's ToolLoopAgent and Output.object set no
  // max_tokens, so the server default applies. A hardcoded cap would
  // false-negative a reasoning model that emits content after a long chain
  // of thought. The tool phase and the parse phase also never share tools + response_format
  // (ADR-0026 grammar-compile split).
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl: HttpFetch = async (_url, init) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    bodies.push(body);
    const messages = (body["messages"] as readonly unknown[]) ?? [];
    const hasTools = Array.isArray(body["tools"]) && (body["tools"] as unknown[]).length > 0;
    if (!hasTools) {
      if (messages.length === 1) return chatResponse({ content: "pong" });
      return chatResponse({ content: JSON.stringify(TRIAGE_ENVELOPE) });
    }
    if (messages.length > 2) return chatResponse({ content: "done" });
    return chatResponse({ toolCalls: [{ id: "c1", name: "read_file", args: `{"path":"${TICKET}"}` }] });
  };
  await runRoleProbes(ctxFor("triage"), envWith(fetchImpl), { requests: 0, fiveXX: 0 }, FAST);

  const hasTools = (b: Record<string, unknown>): boolean =>
    Array.isArray(b["tools"]) && (b["tools"] as unknown[]).length > 0;
  const phase1 = bodies.filter(hasTools);
  assert.ok(phase1.length > 0, "expected tool-phase requests");
  for (const b of phase1) {
    assert.equal(b["max_tokens"], undefined, "the tool phase must omit max_tokens");
    assert.equal(b["response_format"], undefined, "the tool phase must not set response_format");
  }

  // Parse phase: no tools, full message history, response_format set.
  const phase2 = bodies.filter(
    (b) => !hasTools(b) && ((b["messages"] as unknown[]) ?? []).length > 1,
  );
  assert.ok(phase2.length > 0, "expected a parse-phase envelope request");
  for (const b of phase2) {
    assert.equal(b["max_tokens"], undefined, "the parse phase must omit max_tokens");
    assert.ok(b["response_format"] !== undefined, "the parse phase must set response_format");
  }
});

test("runRoleProbes fails R_args_schema when arguments break the tool schema", async () => {
  const fetchImpl: HttpFetch = async (_url, init) => {
    const body = JSON.parse(String(init.body)) as { tools?: unknown; messages?: readonly unknown[] };
    const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
    if (!hasTools) {
      if ((body.messages?.length ?? 0) === 1) return chatResponse({ content: "pong" });
      return chatResponse({ content: JSON.stringify(TRIAGE_ENVELOPE) });
    }
    return chatResponse({ toolCalls: [{ id: "c1", name: "read_file", args: '{"path":42}' }] });
  };
  const run = await runRoleProbes(ctxFor("triage"), envWith(fetchImpl), { requests: 0, fiveXX: 0 }, FAST);
  const argsSchema = run.results.find((r) => r.id === "R_args_schema");
  assert.equal(argsSchema?.status, "fail");
});

test("runRoleProbes flags a stalled loop and skips the terminal", async () => {
  const fetchImpl: HttpFetch = async (_url, init) => {
    const body = JSON.parse(String(init.body)) as { tools?: unknown; messages?: readonly unknown[] };
    const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
    if (!hasTools) {
      if ((body.messages?.length ?? 0) === 1) return chatResponse({ content: "pong" });
      return chatResponse({ content: JSON.stringify(TRIAGE_ENVELOPE) });
    }
    // Always re-issue the same read_file call → stall.
    return chatResponse({ toolCalls: [{ id: "c1", name: "read_file", args: `{"path":"${TICKET}"}` }] });
  };
  const run = await runRoleProbes(ctxFor("triage"), envWith(fetchImpl), { requests: 0, fiveXX: 0 }, FAST);
  const byId = new Map(run.results.map((r) => [r.id, r.status]));
  assert.equal(byId.get("R_loop"), "fail");
  assert.equal(byId.get("R_terminal"), "skip");
});

test("runRoleProbes fails the terminal when the parse phase emits a hallucinated quote", async () => {
  const fetchImpl: HttpFetch = async (_url, init) => {
    const body = JSON.parse(String(init.body)) as { tools?: unknown; messages?: readonly unknown[] };
    const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
    if (!hasTools) {
      if ((body.messages?.length ?? 0) === 1) return chatResponse({ content: "pong" });
      const envelope = {
        ...TRIAGE_ENVELOPE,
        triage_analysis: { ...TRIAGE_ENVELOPE.triage_analysis, body_quote: "This sentence is invented entirely." },
      };
      return chatResponse({ content: JSON.stringify(envelope) });
    }
    if ((body.messages?.length ?? 0) > 2) return chatResponse({ content: "done" });
    return chatResponse({ toolCalls: [{ id: "c1", name: "read_file", args: `{"path":"${TICKET}"}` }] });
  };
  const run = await runRoleProbes(ctxFor("triage"), envWith(fetchImpl), { requests: 0, fiveXX: 0 }, FAST);
  const byId = new Map(run.results.map((r) => [r.id, r.status]));
  assert.equal(byId.get("R_terminal"), "pass");
  assert.equal(byId.get("R_quote"), "fail");
});

test("probeEnvelope surfaces a parse-phase failure on R_terminal", async () => {
  const fetchImpl: HttpFetch = async (_url, init) => {
    const body = JSON.parse(String(init.body)) as { tools?: unknown; messages?: readonly unknown[] };
    const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
    if (!hasTools) {
      if ((body.messages?.length ?? 0) === 1) return chatResponse({ content: "pong" });
      return chatResponse({ content: "not json at all" });
    }
    if ((body.messages?.length ?? 0) > 2) return chatResponse({ content: "done" });
    return chatResponse({ toolCalls: [{ id: "c1", name: "read_file", args: `{"path":"${TICKET}"}` }] });
  };
  const run = await runRoleProbes(ctxFor("triage"), envWith(fetchImpl), { requests: 0, fiveXX: 0 }, FAST);
  const byId = new Map(run.results.map((r) => [r.id, r.status]));
  assert.equal(byId.get("R_terminal"), "fail");
});

test("ProbeHttpError carries the status and a truncated body", () => {
  const err = new ProbeHttpError(400, "bad grammar");
  assert.equal(err.status, 400);
  assert.equal(err.name, "ProbeHttpError");
  assert.match(err.message, /HTTP 400/);
});
