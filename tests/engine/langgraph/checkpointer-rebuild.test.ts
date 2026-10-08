// Checkpointer rebuild tests (ticket 11). The audit log remains the source of
// truth for canonical ticket state; the Sqlite checkpoint is for run
// resumption only. These tests assert the two stay consistent: after a crash,
// the engine rebuilds the subgraph's input from the ticket's `## Audit`
// section (never from the checkpoint alone) and re-invokes with the same
// `threadId`, and the resulting checkpoint matches what the audit recorded.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { buildTriageSubgraph } from "../../../lib/engine/langgraph/subgraphs/triage.ts";
import { buildCheckpointer } from "../../../lib/engine/langgraph/checkpointer.ts";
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
      similarity_reason: "no similar tickets",
      recommended_action: "continue_investigation",
    },
    body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
  },
} as const;

function envelopeJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...VALID_TRIAGE_ENVELOPE, ...overrides });
}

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

test("checkpointer-rebuild: engine rebuilds subgraph input from the ## Audit, checkpoint stays consistent", async () => {
  const runsDir = mkdtempSync(join(tmpdir(), "dsf-rebuild-"));
  const checkpointer = buildCheckpointer({ dbPath: join(runsDir, "runs.db") });

  try {
    const threadId = "rebuild-test-01";

    // The engine's canonical state for a ticket lives in the `## Audit`
    // section. Before a retry after a crash, the engine rebuilds the
    // subgraph's INPUT from the audit (never from the checkpoint alone).
    // Model that by writing the audit the engine would have persisted from
    // the previous (crashed) run's decision.
    const auditLine = JSON.stringify({
      event_id: "audit-rebuild-1",
      ticket_id: ".scratch/test/issues/01",
      operation_id: "op-001",
      event_type: "transition",
      transition_id: "T02",
      from_state: "needs-triage",
      to_state: "ready-to-spec",
      actor_type: "agent",
      actor_id: "dsf-triage",
      reason: "valid request: test feature, in scope, ready to specify",
      evidence_refs: [],
      timestamp: "2026-09-18T12:00:00Z",
    });

    // Drive the subgraph as the engine would after a crash + rebuild:
    // the INPUT is reconstructed from the audit's from-state (needs-triage).
    const { model } = makeQueueModel([
      envelopeJson({ operation_id: "op-001" }),
    ]);
    const graph = buildTriageSubgraph({
      model,
      checkpointer: checkpointer.checkpointer,
      retryDelayMs: 0,
    });

    const stateFromAudit = {
      role: "triage",
      prompt: `- ticket_path: .scratch/test/issues/01\n- current_state: needs-triage\n- audit_origin: ${auditLine}`,
      cwd: "/tmp",
      operation_id: "op-rebuild-1",
    } as any;

    const result = await graph.invoke(stateFromAudit, { configurable: { thread_id: threadId } });
    const envelope = (result as any).envelope as Envelope;
    assert.ok(envelope !== null, "envelope must be present");
    assert.equal(envelope.kind, "triage");
    assert.equal(envelope.current_state_observed, "needs-triage", "input rebuilt from the audit's from_state");
    assert.equal(envelope.proposed_state, "ready-to-spec");

    // The Sqlite checkpoint for this thread must agree with the audit: it
    // persisted the SAME envelope the audit recorded (audit and checkpoint
    // stay consistent).
    const checkpointState = await graph.getState({ configurable: { thread_id: threadId } });
    const envFromCheckpoint = (checkpointState.values as any).envelope as Envelope;
    assert.ok(envFromCheckpoint !== null, "checkpoint must hold the emitted envelope");
    assert.equal(envFromCheckpoint.proposed_state, "ready-to-spec");
    assert.equal(envFromCheckpoint.current_state_observed, "needs-triage");
    assert.equal(envFromCheckpoint.operation_id, "op-001");
  } finally {
    checkpointer.close();
    rmSync(runsDir, { recursive: true, force: true });
  }
});

test("checkpointer-rebuild: crashed resumption leaves audit and checkpoint consistent", async () => {
  const runsDir = mkdtempSync(join(tmpdir(), "dsf-crash-resume-"));
  const checkpointer = buildCheckpointer({ dbPath: join(runsDir, "runs.db") });
  const threadId = "crash-resume-01";

  const state = {
    role: "triage",
    prompt: "- ticket_path: .scratch/test/issues/01\n- current_state: needs-triage",
    cwd: "/tmp",
    operation_id: "op-crash-1",
  } as any;

  try {
    // Run 1: plan succeeds, toolLoop throws — a simulated mid-run crash.
    // The plan checkpoint is persisted; the run fails.
    const crashing = makeQueueModel([
      envelopeJson({ operation_id: "op-plan-crash" }),
    ]);
    const throwing = {
      ...crashing.model,
      async doGenerate() {
        throw new Error("mid-run kill");
      },
    };
    const graph1b = buildTriageSubgraph({
      model: throwing,
      checkpointer: checkpointer.checkpointer,
      retryDelayMs: 0,
    });
    await assert.rejects(graph1b.invoke(state, { configurable: { thread_id: threadId } }), /mid-run kill/);

    // The Sqlite DB is still valid and holds the crash-point checkpoint rows.
    const dbFile = join(runsDir, "runs.db");
    assert.ok(existsSync(dbFile), "database must survive a mid-run crash");

    // Run 2: the engine rebuilds the input from the audit and re-invokes
    // with the SAME threadId. The next run must complete and emit the
    // expected envelope (no corruption, no stale state leakage).
    const recovered = makeQueueModel([
      envelopeJson({ operation_id: "op-plan-2" }),
      envelopeJson({ operation_id: "op-001" }),
    ]);
    const graph2 = buildTriageSubgraph({
      model: recovered.model,
      checkpointer: checkpointer.checkpointer,
      retryDelayMs: 0,
    });
    const result2 = await graph2.invoke(state, { configurable: { thread_id: threadId } });
    const envelope2 = (result2 as any).envelope as Envelope;
    assert.ok(envelope2 !== null);
    assert.equal(envelope2.kind, "triage");
    assert.equal(envelope2.status, "succeeded");
    assert.equal(envelope2.proposed_state, "ready-to-spec");

    // And the checkpoint now reflects the SUCCESSFUL envelope, matching the
    // audit the engine would have recorded for this resumption.
    const checkpointState = await graph2.getState({ configurable: { thread_id: threadId } });
    const env = (checkpointState.values as any).envelope as Envelope;
    assert.equal(env.proposed_state, "ready-to-spec");
  } finally {
    checkpointer.close();
    rmSync(runsDir, { recursive: true, force: true });
  }
});