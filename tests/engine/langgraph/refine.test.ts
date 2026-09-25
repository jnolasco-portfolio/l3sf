// Refine subgraph tests (ticket 05). Direct subgraph invocation with stub models
// validates the Phase 2 skeleton (tool-loop → emit), spec-sidecar writing from
// the typed refine envelope, rejection of malformed / wrong-kind emissions, and
// dispatch routing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

import { buildRefineSubgraph } from "../../../lib/engine/langgraph/subgraphs/refine.ts";
import { RefineAnalysisSchema } from "../../../lib/engine/envelope.ts";
import { AiError } from "../../../lib/ai/errors.ts";
import { runAgent } from "../../../lib/engine/dispatch.ts";

type RefineSubgraphState = {
  role: string;
  prompt: string;
  cwd: string;
  operation_id: string;
  envelope: any; // DispatchEnvelope | null
  spec_path: string | null;
};

// Valid refine envelope fixture (mirrors tests/engine/dispatch.test.ts fixture).
// Elements must be SPEC_ELEMENTS members (lib/refine-analysis.ts).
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
    elements: ["problem_statement", "testable_acceptance_criteria"],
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

test("refine subgraph: tool-loop → emit writes the spec sidecar and returns a valid refine envelope", async () => {
  const cwd = "/tmp/dsf-sandbox-refine-test";
  const sidecarPath = join(cwd, ".scratch", "refine-test", "spec.md");
  try {
    const { model, calls } = makeQueueModel([envelopeJson(VALID_REFINE_ENVELOPE)]);
    const graph = buildRefineSubgraph({ model, retryDelayMs: 0 });
    const result = await graph.invoke({
      role: "refine",
      prompt: "feature: refine-test\nticket_path: .scratch/refine-test/issues/02-refine-summarize.md\ncurrent_state: ready-to-spec",
      cwd,
      operation_id: "op-refine-1",
    }) as RefineSubgraphState;

    assert.equal(calls.length, 1, "expected exactly one toolLoop model call");
    assert.notStrictEqual(result.envelope, null, "envelope must be present");
    assert.equal(result.envelope.kind, "refine");
    assert.equal(result.envelope.operation_id, "op-002");
    assert.equal(result.envelope.proposed_state, "spec-awaiting-human");
    assert.equal(result.envelope.refine_analysis.spec_version, "2.0.0");
    assert.ok(Array.isArray(result.envelope.refine_analysis.elements));
    assert.ok(
      RefineAnalysisSchema.safeParse(result.envelope.refine_analysis).success,
      "refine_analysis must satisfy RefineAnalysisSchema",
    );
    // Emit writes the durable spec sidecar (non-blocking).
    assert.ok(existsSync(sidecarPath), "spec sidecar should be written by emit");
    const sidecar = (await import("node:fs")).readFileSync(sidecarPath, "utf8");
    assert.match(sidecar, /# Specification/);
    assert.match(sidecar, /Spec Version: 2\.0\.0/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("refine subgraph: malformed emission is rejected (repair loop removed)", async () => {
  const cwd = "/tmp/dsf-sandbox-refine-reject";
  try {
    const badJson = "{ definitely not an envelope }";
    const { model } = makeQueueModel([badJson]);
    const graph = buildRefineSubgraph({ model, retryDelayMs: 0 });

    await assert.rejects(
      graph.invoke({
        role: "refine",
        prompt: "feature: refine-test\nticket_path: .scratch/refine-test/issues/02-refine-summarize.md\ncurrent_state: ready-to-spec",
        cwd,
        operation_id: "op-refine-2",
      }),
      /No object generated/,
      "malformed model output must reject the dispatch (no silent repair)",
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("refine subgraph: a non-refine envelope is auto-corrected to kind refine in emit", async () => {
  // Output.object accepts any DispatchEnvelope kind; the refine emit node guards
  // that the tool loop actually returned its own role's kind by auto-correcting
  // (BUG-10 pattern) and injecting a valid refine_analysis so the repaired
  // envelope still satisfies RefineEnvelopeSchema.
  const cwd = "/tmp/dsf-sandbox-refine-kind";
  try {
    const triageEnvelope = {
      ...VALID_REFINE_ENVELOPE,
      kind: "triage",
      triage_analysis: {
        classification: {
          work_type: "feature",
          urgency: "low",
          impact: "low",
          dependencies: [],
          risks: [],
        },
        duplicate_analysis: {
          is_duplicate: false,
          candidate_ticket_ids: [],
          similarity_reason: "n/a",
          recommended_action: "continue_investigation",
        },
      },
    };
    const { model } = makeQueueModel([JSON.stringify(triageEnvelope)]);
    const graph = buildRefineSubgraph({ model, retryDelayMs: 0 });

    const result = await graph.invoke({
      role: "refine",
      prompt: "feature: refine-test\nticket_path: .scratch/refine-test/issues/02-refine-summarize.md\ncurrent_state: ready-to-spec",
      cwd,
      operation_id: "op-refine-3",
    }) as RefineSubgraphState;

    assert.notStrictEqual(result.envelope, null);
    assert.equal(result.envelope.kind, "refine", "kind should be auto-corrected to refine");
    assert.ok(
      result.envelope.refine_analysis && result.envelope.refine_analysis.elements,
      "corrected envelope must carry a valid refine_analysis",
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("refine subgraph: runAgent({role:'refine', model}) routing returns Envelope (kind refine)", async () => {
  const { model, calls } = makeQueueModel([envelopeJson(VALID_REFINE_ENVELOPE)]);
  const envelope = await runAgent({
    role: "refine",
    prompt: "feature: refine-test\nticket_path: .scratch/refine-test/issues/02-refine-summarize.md\ncurrent_state: ready-to-spec",
    model,
  });
  assert.equal(calls.length, 1);
  assert.notStrictEqual(envelope, null);
  assert.equal(envelope.kind, "refine");
  assert.ok(typeof envelope.operation_id === "string" && envelope.operation_id.length > 0);
});