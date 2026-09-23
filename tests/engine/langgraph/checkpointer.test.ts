// Checkpointer tests (ticket 11). Sqlite checkpointing for LangGraph subgraphs.
// Drives the triage subgraph with a temp-dir-backed Sqlite checkpointer and
// asserts the checkpoint is durable (persisted to `<runsDir>/runs.db`) and
// resumable: an interrupted run with the same `threadId` resumes from the last
// checkpoint via the same SqliteSaver.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";

import { StateGraph, START, END, interrupt, Command, Annotation } from "@langchain/langgraph";

import { buildTriageSubgraph } from "../../../lib/engine/langgraph/subgraphs/triage.ts";
import { buildCheckpointer, threadIdForTicket } from "../../../lib/engine/langgraph/checkpointer.ts";
import { runAgent } from "../../../lib/engine/dispatch.ts";
import type { Envelope } from "../../../lib/engine/envelope.ts";

const VALID_TRIAGE_ENVELOPE = {
  operation_id: "op-001",
  ticket_id: ".scratch/test/issues/01",
  agent: "dsf-triage",
  status: "succeeded",
  proposed_state: "ready-to-spec",
  current_state_observed: "needs-triage",
  reason: "valid request: test feature, in scope, ready to specify",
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
    },
  },
} as const;

function envelopeJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...VALID_TRIAGE_ENVELOPE, ...overrides });
}

// AI SDK v5-compatible stub model (mirrors triage.test.ts).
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
      const stream = new ReadableStream({
        start(controller: any) {
          const text = calls.length < texts.length ? texts[calls.length]! : texts[texts.length - 1]!;
          calls.push(text);
          controller.enqueue({ type: "text-start", id: "t1" });
          controller.enqueue({ type: "text-delta", id: "t1", delta: text });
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
  } as any;
  return { model, calls };
}

const TRIAGE_STATE = {
  role: "triage",
  prompt: "- ticket_path: .scratch/dsf-v0/issues/01-hello-world.md\n- current_state: needs-triage",
  cwd: "/tmp",
  operation_id: "op-1",
} as any;

test("checkpointer: triage subgraph persists a checkpoint to Sqlite", async () => {
  const runsDir = mkdtempSync(join(tmpdir(), "dsf-checkpointer-test-"));
  const checkpointer = buildCheckpointer({ dbPath: join(runsDir, "runs.db") });

  try {
    const { model } = makeQueueModel([
      envelopeJson({ operation_id: "op-plan-1" }),
      envelopeJson({ operation_id: "op-001" }),
    ]);

    const graph = buildTriageSubgraph({
      model,
      checkpointer: checkpointer.checkpointer,
      retryDelayMs: 0,
    });

    const threadId = "triage-checkpoint-01";
    const result = await graph.invoke(TRIAGE_STATE, { configurable: { thread_id: threadId } });

    assert.ok((result as any).envelope !== null);
    const envelope = (result as any).envelope as Envelope;
    assert.equal(envelope.kind, "triage");
    assert.equal(envelope.status, "succeeded");

    // Verify checkpoint was written to Sqlite
    const dbFile = join(runsDir, "runs.db");
    assert.ok(existsSync(dbFile), "Sqlite database file should exist");

    // The Checkpointer must expose the terminal checkpoint for the thread:
    // the envelope is the subgraph's final state, so it proves the run state
    // was persisted for crash-resumption, not just emitted transiently.
    const checkpointState = await graph.getState({ configurable: { thread_id: threadId } });
    assert.ok(checkpointState.values !== undefined, "checkpoint state should be readable");
    const envFromCheckpoint = (checkpointState.values as any).envelope;
    assert.ok(envFromCheckpoint !== null && envFromCheckpoint !== undefined, "checkpoint must contain the envelope");
    assert.equal(envFromCheckpoint.kind, "triage");
    assert.equal(envFromCheckpoint.status, "succeeded");
  } finally {
    checkpointer.close();
    rmSync(runsDir, { recursive: true, force: true });
  }
});

// The genuine LangGraph crash-resumption mechanism: a graph that hits
// `interrupt()` mid-run persists a checkpoint; re-invoking with the SAME
// threadId resumes from that checkpoint (it does NOT re-execute the nodes
// that already completed). Ticket 11's "kills the tool-loop driver mid-run,
// restarts with the same threadId" is exactly this contract.
test("checkpointer: interrupted run resumes from last checkpoint with same threadId", async () => {
  const runsDir = mkdtempSync(join(tmpdir(), "dsf-checkpointer-resume-"));
  const checkpointer = buildCheckpointer({ dbPath: join(runsDir, "runs.db") });
  const threadId = "interrupt-resume-01";

  const Counter = Annotation.Root({
    value: Annotation<number>,
    resume: Annotation<unknown>,
  });

  const graph = new StateGraph(Counter)
    .addNode("step1", (state) => ({ value: state.value + 1 }))
    .addNode("pause", async (state) => {
      const answer = interrupt<any, number>("need a number");
      return { value: state.value + answer, resume: answer };
    })
    .addNode("step3", (state) => ({ value: state.value * 2 }))
    .addEdge(START, "step1")
    .addEdge("step1", "pause")
    .addEdge("pause", "step3")
    .addEdge("step3", END)
    .compile({ checkpointer: checkpointer.checkpointer });

  try {
    // Run 1: step1 runs (1 -> 2), pause interrupts mid-run, the checkpoint
    // after step1 is persisted. This is the "kill the tool-loop driver
    // mid-run" moment.
    const run1 = await graph.invoke({ value: 1 }, { configurable: { thread_id: threadId } });
    assert.ok(Array.isArray((run1 as any).__interrupt__), "run should have interrupted");

    // Run 2: resume with the SAME threadId + a Command(resume) value.
    // step1 must NOT re-run (value stays 2 from the checkpoint), pause
    // resumes with the answer, and step3 doubles the result.
    const run2 = await graph.invoke(
      new Command({ resume: 3 }),
      { configurable: { thread_id: threadId } },
    );
    assert.equal((run2 as any).value, 10, "expected 2 + 3 = 5, doubled to 10");
    assert.equal((run2 as any).resume, 3, "resume value should be threaded through the checkpoint");
  } finally {
    checkpointer.close();
    rmSync(runsDir, { recursive: true, force: true });
  }
});

test("checkpointer: different threadIds produce independent runs", async () => {
  const runsDir = mkdtempSync(join(tmpdir(), "dsf-checkpointer-isolation-"));
  const checkpointer = buildCheckpointer({ dbPath: join(runsDir, "runs.db") });

  try {
    const a = makeQueueModel([
      envelopeJson({ operation_id: "op-plan-A" }),
      envelopeJson({ operation_id: "op-A" }),
    ]);
    const graphA = buildTriageSubgraph({
      model: a.model,
      checkpointer: checkpointer.checkpointer,
      retryDelayMs: 0,
    });
    await graphA.invoke({
      ...TRIAGE_STATE,
      prompt: "- ticket_path: .scratch/a/issues/01\n- current_state: needs-triage",
      operation_id: "op-A",
    }, { configurable: { thread_id: "thread-A" } });

    const b = makeQueueModel([
      envelopeJson({ operation_id: "op-plan-B" }),
      envelopeJson({ operation_id: "op-B" }),
    ]);
    const graphB = buildTriageSubgraph({
      model: b.model,
      checkpointer: checkpointer.checkpointer,
      retryDelayMs: 0,
    });
    const resultB = await graphB.invoke({
      ...TRIAGE_STATE,
      prompt: "- ticket_path: .scratch/b/issues/01\n- current_state: needs-triage",
      operation_id: "op-B",
    }, { configurable: { thread_id: "thread-B" } });

    const envelopeB = (resultB as any).envelope as Envelope;
    assert.ok(envelopeB !== null);
    assert.equal(envelopeB.kind, "triage");
    // Thread B ran its own model calls (its checkpoint is independent).
    assert.equal(b.calls.length, 2);
  } finally {
    checkpointer.close();
    rmSync(runsDir, { recursive: true, force: true });
  }
});

test("checkpointer: buildCheckpointer creates .runs directory if missing", () => {
  const runsDir = mkdtempSync(join(tmpdir(), "dsf-checkpointer-createdir-"));
  const dbPath = join(runsDir, ".runs", "runs.db");
  try {
    const checkpointer = buildCheckpointer({ dbPath });
    assert.ok(existsSync(dbPath), "Sqlite file should be created eagerly");
    checkpointer.close();
  } finally {
    rmSync(runsDir, { recursive: true, force: true });
  }
});

test("dispatch: runAgent threads threadId into the subgraph checkpoint", async () => {
  const runsDir = mkdtempSync(join(tmpdir(), "dsf-dispatch-thread-"));
  const checkpointer = buildCheckpointer({ dbPath: join(runsDir, "runs.db") });
  try {
    const { model } = makeQueueModel([
      envelopeJson({ operation_id: "op-plan-1" }),
      envelopeJson({ operation_id: "op-001" }),
    ]);
    const envelope = await runAgent({
      role: "triage",
      prompt: "- ticket_path: .scratch/test/issues/01\n- current_state: needs-triage",
      model,
      dsfHomeOverride: runsDir,
      checkpointer,
      threadId: "dispatch-thread-01",
    });
    assert.equal(envelope.kind, "triage");
    assert.equal(envelope.status, "succeeded");

    // The injected checkpointer is caller-owned: the dispatch primitive must
    // NOT close it, and the run's checkpoint must be readable under the
    // threadId that was threaded into `graph.invoke`'s config.
    const graph = buildTriageSubgraph({
      model,
      checkpointer: checkpointer.checkpointer,
      retryDelayMs: 0,
    });
    const checkpointState = await graph.getState({ configurable: { thread_id: "dispatch-thread-01" } });
    const env = (checkpointState.values as any).envelope as Envelope;
    assert.ok(env !== null && env !== undefined, "checkpoint must be persisted under the threaded threadId");
    assert.equal(env.kind, "triage");
    assert.equal(env.status, "succeeded");
  } finally {
    checkpointer.close();
    rmSync(runsDir, { recursive: true, force: true });
  }
});

test("dispatch: runner-built checkpointer is closed after the run", async () => {
  const runsDir = mkdtempSync(join(tmpdir(), "dsf-dispatch-close-"));
  try {
    const { model } = makeQueueModel([
      envelopeJson({ operation_id: "op-plan-1" }),
      envelopeJson({ operation_id: "op-001" }),
    ]);
    const envelope = await runAgent({
      role: "triage",
      prompt: "- ticket_path: .scratch/test/issues/01\n- current_state: needs-triage",
      model,
      dsfHomeOverride: runsDir,
    });
    assert.equal(envelope.kind, "triage");

    // The dispatch primitive built the checkpointer itself, so it must close
    // it after the run (the Sqlite connection holds a file lock). Re-opening
    // the same db file immediately proves the lock was released.
    const dbPath = join(runsDir, ".runs", "runs.db");
    assert.ok(existsSync(dbPath), "default checkpointer wrote to <dsfHome>/.runs/runs.db");
    const reopened = buildCheckpointer({ dbPath });
    reopened.close();
  } finally {
    rmSync(runsDir, { recursive: true, force: true });
  }
});

test("checkpointer: threadIdForTicket derives <feature>-<NN> from the ticket filename", () => {
  // Matches the tracker layout `.scratch/<feature>/issues/<NN>-<slug>.md`.
  assert.equal(threadIdForTicket({ feature: "vercel-langgraph", ticketNN: "11" }), "vercel-langgraph-11");
  assert.equal(threadIdForTicket({ feature: "dsf-v0", ticketNN: "04" }), "dsf-v0-04");
  // Zero-padding is preserved verbatim — the NN is a filename segment, not a
  // numeric count.
  assert.equal(threadIdForTicket({ feature: "ci", ticketNN: "10" }), "ci-10");
});

test("checkpointer: checkpointer.close() releases the file lock", async () => {
  const runsDir = mkdtempSync(join(tmpdir(), "dsf-checkpointer-close-"));
  const dbPath = join(runsDir, "runs.db");

  const first = buildCheckpointer({ dbPath });
  const { model } = makeQueueModel([
    envelopeJson({ operation_id: "op-plan-1" }),
    envelopeJson({ operation_id: "op-001" }),
  ]);
  const graph1 = buildTriageSubgraph({
    model,
    checkpointer: first.checkpointer,
    retryDelayMs: 0,
  });
  await graph1.invoke({ ...TRIAGE_STATE, operation_id: "op-1" }, { configurable: { thread_id: "close-test" } });

  // Close should not throw
  first.close();

  // Re-opening the same db file should work (lock released)
  const second = buildCheckpointer({ dbPath });
  second.close();
  rmSync(runsDir, { recursive: true, force: true });
});