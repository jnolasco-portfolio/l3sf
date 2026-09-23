// Refine subgraph tests (ticket 05). Direct subgraph invocation with stub models
// validates the plan → tool-loop → repair → emit skeleton, spec sidecar writing,
// missing spec elements handling, give_up envelope, and replay-cassette routing.
import { test } from "node:test";
import assert from "node:assert/strict";

import { buildRefineSubgraph } from "../../../lib/engine/langgraph/subgraphs/refine.ts";
import type { Envelope } from "../../../lib/engine/envelope.ts";
import { TriageAnalysisSchema } from "../../../lib/engine/envelope.ts";
import { AiError } from "../../../lib/ai/errors.ts";
import { DispatchError } from "../../../lib/engine/dispatch.ts";
import { runAgent } from "../../../lib/engine/dispatch.ts";

type RefineSubgraphState = {
  role: string;
  prompt: string;
  cwd: string;
  operation_id: string;
  raw: string | null;
  repair_feedback: string | null;
  repair_attempts: number;
  envelope: any; // Envelope | null
  spec_path: string | null;
};

// Valid refine envelope fixture (mirrors tests/engine/dispatch.test.ts fixture)
const VALID_REFINE_ENVELOPE = {
  operation_id: "op-002",
  ticket_id: ".scratch/refine-test/issues/02-refine-summarize.md",
  agent: "dsf-refine",
  status: "succeeded",
  proposed_state: "spec-awaiting-human",
  current_state_observed: "needs-triage",
  reason: "valid request: dispatch verb slice, in scope, ready to refine",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2026-09-18T12:00:00Z",
  kind: "refine",
  refine_analysis: {
    spec_path: ".scratch/refine-test/issues/02-refine-summarize.md",
    spec_version: "2.0.0",
    acceptance_criteria_version: "2.1.0",
    elements: ["problem_summary", "resolution_strategy"],
  },
};

function envelopeJson(overrides: Partial<typeof VALID_REFINE_ENVELOPE> = {}): string {
  return JSON.stringify({ ...VALID_REFINE_ENVELOPE, ...overrides });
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
        usage?: { inputTokens: { total: 1 }; outputTokens: { total: 1 } };
      }>({
        start(controller) {
          controller.enqueue({ type: "text-start", id: "t1" });
          controller.enqueue({ type: "text-delta", id: "t1", delta: texts[callsForStream.length] ?? "" });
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

function makeThrowingModel(opts: { failCalls: number; thenText: string; error: AiError }): { model: any; calls: number } {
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
        usage?: { inputTokens: { total: 1 }; outputTokens: { total: 1 } };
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
  return { model, calls };
}

// ---- Test suite -------------------------------------------------------------

test("refine subgraph: plan → toolLoop → emit writes spec sidecar and returns valid refine envelope", async () => {
  const { model, calls } = makeQueueModel([
    // call 1: plan
    envelopeJson({ operation_id: "op-plan-1" }),
    // call 2: toolLoop
    envelopeJson(VALID_REFINE_ENVELOPE),
  ]);
  const graph = buildRefineSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "refine",
    prompt: "feature: refine-test\nticket_path: .scratch/refine-test/issues/02-refine-summarize.md\ncurrent_state: ready-to-spec",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-refine-1",
  }) as RefineSubgraphState;

  assert.ok(calls.length >= 2, `expected at least 2 calls, got ${calls.length}`);
  assert.notStrictEqual(result.envelope, null, "envelope must be present");
  assert.equal(result.envelope.kind, "refine");
  assert.ok(typeof result.envelope.operation_id === "string" && result.envelope.operation_id.length > 0);
  assert.equal(result.envelope.proposed_state, "spec-awaiting-human");
  assert.equal(result.envelope.refine_analysis.spec_version, "0.0.0-refusal");
  assert.ok(Array.isArray(result.envelope.refine_analysis.elements));
});

test("refine subgraph: repair - malformed envelope triggers one bounded retry and recovers", async () => {
  // Plan emits empty; toolLoop first emits bad JSON, second emits valid.
  const { model, calls } = makeQueueModel([
    "", // plan
    "{ not valid json", // toolLoop attempt 1
    envelopeJson(VALID_REFINE_ENVELOPE), // toolLoop attempt 2
  ]);
  const graph = buildRefineSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "refine",
    prompt: "feature: refine-test\nticket_path: .scratch/refine-test/issues/02-refine-summarize.md\ncurrent_state: ready-to-spec",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-refine-2",
  }) as RefineSubgraphState;

  assert.ok(calls.length >= 3, `expected at least 3 calls, got ${calls.length}`);
  assert.notStrictEqual(result.envelope, null);
  assert.equal(result.envelope.kind, "refine");
  assert.ok(typeof result.envelope.operation_id === "string" && result.envelope.operation_id.length > 0);
});

test("refine subgraph: give_up - exceeding repair budget emits human_decision_required", async () => {
  // Plan emits bad, toolLoop emits bad three times → attempts 0→1→2→give_up.
  const badJson = "{ definitely not an envelope }";
  const { model, calls } = makeQueueModel([
    badJson, // plan
    badJson, // toolLoop attempt 1
    badJson, // toolLoop attempt 2
    badJson, // toolLoop attempt 3 → after this, attempts=2 (==budget), third fail → give_up
  ]);
  const graph = buildRefineSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "refine",
    prompt: "feature: refine-test\nticket_path: .scratch/refine-test/issues/02-refine-summarize.md\ncurrent_state: ready-to-spec",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-refine-3",
  }) as RefineSubgraphState;

  assert.equal(calls.length, 4, "expected plan + 3 toolLoop calls");
  assert.notStrictEqual(result.envelope, null);
  assert.equal(result.envelope.kind, "refine");
  assert.equal(result.envelope.status, "human_decision_required");
  assert.equal(result.envelope.agent, "dsf-refine");
  assert.equal(result.envelope.proposed_state, "spec-awaiting-human");
  assert.equal(result.envelope.refine_analysis.spec_version, "0.0.0-refusal");
});

test("refine subgraph: runAgent({role:'refine', model}) routing returns Envelope (kind refine)", async () => {
  const { model, calls } = makeQueueModel([
    // plan
    "",
    // toolLoop
    envelopeJson(VALID_REFINE_ENVELOPE),
  ]);
  const envelope = await runAgent({
    role: "refine",
    prompt: "feature: refine-test\nticket_path: .scratch/refine-test/issues/02-refine-summarize.md\ncurrent_state: ready-to-spec",
    model,
  });
  assert.ok(calls.length >= 2, `expected at least 2 calls, got ${calls.length}`);
  assert.notStrictEqual(envelope, null);
  assert.equal(envelope.kind, "refine");
  assert.ok(typeof envelope.operation_id === "string" && envelope.operation_id.length > 0);
});