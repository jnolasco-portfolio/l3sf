// Refine subgraph tests (ticket 05). Direct subgraph invocation with stub models
// validates the Phase 2 skeleton (tool-loop → emit), spec-sidecar writing from
// the typed refine envelope, rejection of malformed / wrong-kind emissions, and
// dispatch routing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { buildRefineSubgraph } from "../../../lib/engine/langgraph/subgraphs/refine.ts";
import { RefineAnalysisSchema } from "../../../lib/engine/envelope.ts";
import { AiError } from "../../../lib/ai/errors.ts";
import { runAgent } from "../../../lib/engine/dispatch.ts";
import { SPEC_ELEMENTS, SPEC_SECTION_HEADINGS } from "../../../lib/refine-analysis.ts";
import { parseRefineSpec, specMetadataMatches } from "../../../lib/refine-spec.ts";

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
    // The refine prompt requires all 15 template elements.
    elements: [...SPEC_ELEMENTS],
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
    const sidecar = readFileSync(sidecarPath, "utf8");

    // The sidecar is asserted through the parser, not through its text: the
    // contract is "the engine can read back what emit wrote", so a cosmetic
    // reformat stays green and a format change fails.
    const parsed = parseRefineSpec(sidecar);
    assert.equal(
      parsed.ok,
      true,
      `emit wrote a spec the engine cannot parse: ${parsed.ok ? "" : JSON.stringify(parsed.issues)}`,
    );
    if (!parsed.ok) return;
    assert.equal(parsed.spec.spec_version, result.envelope.refine_analysis.spec_version);
    assert.equal(
      parsed.spec.acceptance_criteria_version,
      result.envelope.refine_analysis.acceptance_criteria_version,
    );
    assert.deepEqual(parsed.spec.sections, [...SPEC_ELEMENTS]);
    assert.equal(
      specMetadataMatches(result.envelope.refine_analysis, parsed.spec),
      true,
      "the envelope's refine_analysis must match the spec it points at",
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("refine subgraph: emit writes a canonical `## ` heading for every element the envelope reported", async () => {
  // A run that reports a subset of the template gets exactly those sections,
  // under the canonical heading for each element (lib/refine-analysis.ts).
  const cwd = "/tmp/dsf-sandbox-refine-partial";
  const sidecarPath = join(cwd, ".scratch", "refine-test", "spec.md");
  const reported = ["problem_statement", "edge_cases", "open_questions"] as const;
  try {
    const { model } = makeQueueModel([
      envelopeJson({
        refine_analysis: {
          ...VALID_REFINE_ENVELOPE.refine_analysis,
          elements: [...reported],
        },
      }),
    ]);
    const graph = buildRefineSubgraph({ model, retryDelayMs: 0 });
    const result = await graph.invoke({
      role: "refine",
      prompt: "feature: refine-test\nticket_path: .scratch/refine-test/issues/02-refine-summarize.md\ncurrent_state: ready-to-spec",
      cwd,
      operation_id: "op-refine-partial",
    }) as RefineSubgraphState;

    const sidecar = readFileSync(sidecarPath, "utf8");
    for (const element of reported) {
      assert.ok(
        sidecar.includes(`\n## ${SPEC_SECTION_HEADINGS[element]}\n`),
        `expected a "## ${SPEC_SECTION_HEADINGS[element]}" section for ${element}`,
      );
    }
    // The parser reports exactly the reported elements, and no others.
    const parsed = parseRefineSpec(sidecar);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.deepEqual(parsed.spec.sections, [...reported]);
    // Versions still round-trip, so the parse succeeds; the gate rejects this
    // run only because it skipped required sections.
    assert.equal(parsed.spec.spec_version, "2.0.0");
    assert.equal(parsed.spec.acceptance_criteria_version, "2.1.0");
    assert.equal(
      specMetadataMatches(result.envelope.refine_analysis, parsed.spec),
      false,
      "a run that skipped required sections must not satisfy the metadata gate",
    );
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