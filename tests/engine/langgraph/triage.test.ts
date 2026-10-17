// Triage subgraph tests (ticket 04). Direct subgraph invocation with stub models
// validates the two-phase skeleton (tool-loop → emit), typed-envelope production
// via Output.object({ schema: DispatchEnvelopeSchema }), rejection of malformed
// emissions (the tool-phase repair/give-up loop was removed), and dispatch routing.
import { test } from "node:test";
import assert from "node:assert/strict";

import { buildTriageSubgraph } from "../../../lib/engine/langgraph/subgraphs/triage.ts";
import { TriageAnalysisSchema } from "../../../lib/engine/envelope.ts";
import { AiError } from "../../../lib/ai/errors.ts";
import { runAgent } from "../../../lib/engine/dispatch.ts";

type TriageSubgraphState = {
  role: string;
  prompt: string;
  cwd: string;
  operation_id: string;
  envelope: any; // DispatchEnvelope | null
};

// Shared valid triage envelope fixture (mirrors tests/engine/dispatch.test.ts fixture)
const VALID_TRIAGE_ENVELOPE = {
  operation_id: "op-001",
  ticket_id: ".scratch/engine-inversion/issues/03-dispatch-verb-triage-only.md",
  agent: "dsf-triage",
  status: "succeeded",
  proposed_state: "ready-to-spec",
  current_state_observed: "needs-triage",
  reason: "valid request: dispatch verb slice, in scope, ready to specify",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2026-09-18T12:00:00Z",
  kind: "triage",
  triage_analysis: {
    classification: {
      work_type: "feature",
      urgency: "medium",
      impact: "medium",
      dependencies: [],
      risks: [],
    },
    duplicate_analysis: {
      is_duplicate: false,
      candidate_ticket_ids: [],
      similarity_reason: "no similar ticket covers this end-to-end dispatch slice",
      recommended_action: "continue_investigation",
    },
    body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
  },
};

function envelopeJson(overrides: Partial<typeof VALID_TRIAGE_ENVELOPE> = {}): string {
  return JSON.stringify({ ...VALID_TRIAGE_ENVELOPE, ...overrides });
}

// ---- Helper stub models -----------------------------------------------------

function makeQueueModel(texts: readonly string[]): { model: any; calls: string[] } {
  const calls: string[] = [];
  const model = {
    specificationVersion: "v4",
    provider: "stub-queue",
    modelId: "stub/queue",
    supportedUrls: {},
    generateId: () => "stub-id",
    async doGenerate() {
      const text = calls.length < texts.length ? texts[calls.length]! : texts[texts.length - 1]!;
      calls.push(text);
      return { content: [{ type: "text", text }], finishReason: { unified: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] };
    },
    async doStream() {
      const callsForStream: string[] = [];
      const stream = new ReadableStream<{
        type: string;
        id?: string;
        delta?: string;
        finishReason?: { unified: "stop" };
        usage?: { inputTokens: { total: 1 }, outputTokens: { total: 1 } };
      }>({
        start(controller) {
          controller.enqueue({ type: "text-start", id: "t1" });
          const streamText = texts[callsForStream.length] ?? "";
          controller.enqueue({ type: "text-delta", id: "t1", delta: streamText });
          controller.enqueue({ type: "text-end", id: "t1" });
          controller.enqueue({ type: "finish", finishReason: { unified: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } } });
          controller.close();
        },
      });
      return {
        stream,
        response: { id: "stub-response", timestamp: new Date(), modelId: "stub/queue" },
      };
    },
  } as unknown as any;
  return { model, calls };
}

function makeThrowingModel(opts: { failCalls: number; thenText: string; error: AiError }): { model: any; callCount: () => number } {
  let calls = 0;
  const model = {
    specificationVersion: "v4",
    provider: "stub-flaky",
    modelId: "stub/flaky",
    supportedUrls: {},
    generateId: () => "stub-id",
    async doGenerate() {
      calls += 1;
      if (calls <= opts.failCalls) throw opts.error;
      return { content: [{ type: "text", text: opts.thenText }], finishReason: { unified: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] };
    },
    async doStream() {
      calls += 1;
      if (calls <= opts.failCalls) throw opts.error;
      const stream = new ReadableStream<{
        type: string;
        id?: string;
        delta?: string;
        finishReason?: { unified: "stop" };
        usage?: { inputTokens: { total: 1 }, outputTokens: { total: 1 } };
      }>({
        start(controller) {
          controller.enqueue({ type: "text-start", id: "t1" });
          controller.enqueue({ type: "text-delta", id: "t1", delta: opts.thenText });
          controller.enqueue({ type: "text-end", id: "t1" });
          controller.enqueue({ type: "finish", finishReason: { unified: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } } });
          controller.close();
        },
      });
      return {
        stream,
        response: { id: "stub-response", timestamp: new Date(), modelId: "stub/flaky" },
      };
    },
  } as unknown as any;
  // `calls` is a closure variable, so the counter must be read through a
  // getter. Returning the number itself snapshots it at 0 and every
  // "retried at least twice" assertion silently becomes unfalsifiable.
  return { model, callCount: () => calls };
}

// ---- Test suite -------------------------------------------------------------

test("triage subgraph: tool-loop → emit returns a valid typed triage envelope", async () => {
  // Parse phase: a single tool-loop call produces the typed envelope via Output.object.
  const { model, calls } = makeQueueModel([envelopeJson(VALID_TRIAGE_ENVELOPE)]);
  const graph = buildTriageSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "triage",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/01-hello-world.md\n- current_state: needs-triage",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-triage-1",
  }) as TriageSubgraphState;

  assert.equal(calls.length, 2, "expected one tool-phase call and one parse-phase call");
  assert.notStrictEqual(result.envelope, null, "envelope must be present");
  assert.equal(result.envelope.kind, "triage");
  assert.equal(result.envelope.operation_id, "op-001");
  assert.equal(result.envelope.proposed_state, "ready-to-spec");
  assert.equal(result.envelope.current_state_observed, "needs-triage");
  assert.ok(TriageAnalysisSchema.safeParse(result.envelope.triage_analysis).success);
});

test("triage subgraph: malformed emission is rejected (repair loop removed)", async () => {
  // Parse phase: Output.object parses the model text; non-JSON output throws
  // NoObjectGeneratedError instead of feeding a repair turn.
  const badJson = "{ definitely not an envelope }";
  const { model } = makeQueueModel([badJson]);
  const graph = buildTriageSubgraph({ model, retryDelayMs: 0 });

  await assert.rejects(
    graph.invoke({
      role: "triage",
      prompt: "- ticket_path: .scratch/dsf-v0/issues/01-hello-world.md\n- current_state: needs-triage",
      cwd: "/tmp/dsf-sandbox",
      operation_id: "op-triage-2",
    }),
    /No object generated/,
    "malformed model output must reject the dispatch (no silent repair)",
  );
});

test("triage subgraph: schema-invalid emission is rejected at the envelope boundary", async () => {
  // Valid JSON that violates DispatchEnvelopeSchema (e.g. an out-of-union
  // status) is rejected by Output.object's schema pass, not repaired.
  const { model } = makeQueueModel([envelopeJson({ status: "sideways" } as any)]);
  const graph = buildTriageSubgraph({ model, retryDelayMs: 0 });

  await assert.rejects(
    graph.invoke({
      role: "triage",
      prompt: "- ticket_path: .scratch/dsf-v0/issues/01-hello-world.md\n- current_state: needs-triage",
      cwd: "/tmp/dsf-sandbox",
      operation_id: "op-triage-3",
    }),
    /No object generated/,
  );
});

// Regression: a transient model failure inside the tool loop is retried with
// backoff rather than surfacing to the caller. `retryDelayMs: 0` keeps the
// backoff sleep at zero so the assertion stays on the call count, not wall
// clock.
test("triage subgraph: transient retry - TIMEOUT inside tool loop retries with backoff (fast path)", async () => {
  const { model, callCount } = makeThrowingModel({
    failCalls: 1, // first call throws, second succeeds
    thenText: envelopeJson(VALID_TRIAGE_ENVELOPE),
    error: new AiError("TIMEOUT", "upstream timed out"),
  });
  const graph = buildTriageSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "triage",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/01-hello-world.md\n- current_state: needs-triage",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-triage-4",
  }) as TriageSubgraphState;

  assert.notStrictEqual(result.envelope, null);  // retry passes after transient failure
  assert.ok(callCount() >= 2, "expected at least 2 model calls (retry after TIMEOUT)");
  assert.equal(result.envelope.kind, "triage");
  assert.equal(result.envelope.proposed_state, "ready-to-spec");
});

test("triage subgraph: transient retry - RATE_LIMITED inside tool loop retries with backoff (fast path)", async () => {
  const { model, callCount } = makeThrowingModel({
    failCalls: 1,
    thenText: envelopeJson(VALID_TRIAGE_ENVELOPE),
    error: new AiError("RATE_LIMITED", "rate limit exceeded"),
  });
  const graph = buildTriageSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "triage",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/01-hello-world.md\n- current_state: needs-triage",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-triage-5",
  }) as TriageSubgraphState;

  assert.notStrictEqual(result.envelope, null);
  assert.ok(callCount() >= 2, "expected at least 2 model calls (retry after RATE_LIMITED)");
  assert.equal(result.envelope.kind, "triage");
  assert.equal(result.envelope.proposed_state, "ready-to-spec");
});

test("triage subgraph: runAgent({role:'triage', model}) routing returns Envelope (kind triage)", async () => {
  const { model, calls } = makeQueueModel([envelopeJson(VALID_TRIAGE_ENVELOPE)]);
  const envelope = await runAgent({
    role: "triage",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/01-hello-world.md\n- current_state: needs-triage",
    model,
  });
  assert.equal(calls.length, 2, "expected one tool-phase call and one parse-phase call");
  assert.notStrictEqual(envelope, null);
  assert.equal(envelope.kind, "triage");
  assert.equal(envelope.operation_id, "op-001");
  assert.equal(envelope.proposed_state, "ready-to-spec");
});
test("triage subgraph: DSF_REPLAY_ENVELOPE as inline JSON string (DSF-001)", async () => {
  // Regression test for DSF-001: when DSF_REPLAY_ENVELOPE is set to a JSON
  // string (not a file path), the dispatch should use it directly instead of
  // throwing ENOENT and falling through to getModel() which may fail.
  const { model, calls } = makeQueueModel([envelopeJson(VALID_TRIAGE_ENVELOPE)]);
  const graph = buildTriageSubgraph({ model, retryDelayMs: 0 });

  // Simulate what dispatch.ts does: call resolveReplayModel() before getModel()
  // The fix should parse the string directly, not try to read it as a file.
  const inlineEnvelope = envelopeJson(VALID_TRIAGE_ENVELOPE);
  process.env["DSF_REPLAY_ENVELOPE"] = inlineEnvelope;
  try {
    const { resolveReplayModel } = await import("../../../lib/engine/replay-cassette.ts");
    const replayModel = resolveReplayModel();
    assert.ok(replayModel !== null, "resolveReplayModel must return a stub when DSF_REPLAY_ENVELOPE is a JSON string");
    assert.equal((replayModel as any).provider, "replay", "provider must be 'replay'");
    assert.equal((replayModel as any).modelId, "replay/cassette", "modelId must be 'replay/cassette'");
  } finally {
    delete process.env["DSF_REPLAY_ENVELOPE"];
  }
});
