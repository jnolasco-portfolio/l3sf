// Verify subgraph tests (ticket 08). Direct subgraph invocation with stub models
// validates the plan → tool-loop → repair → emit skeleton, per-criterion
// status validation (passed | failed | not_run | blocked), result/criteria
// consistency, repair-node feedback (missing-status regression), give_up
// envelope, and replay-cassette routing.
import { test } from "node:test";
import assert from "node:assert/strict";

import { buildVerifySubgraph } from "../../../lib/engine/langgraph/subgraphs/verify.ts";
import { VerificationAnalysisSchema } from "../../../lib/engine/envelope.ts";
import { AiError } from "../../../lib/ai/errors.ts";
import { runAgent } from "../../../lib/engine/dispatch.ts";
import {
  ACCEPTANCE_CRITERION_STATUSES,
  allCriteriaPassed,
  failingCriteria,
  formatFailingCriteria,
  unverifiedCriteria,
} from "../../../lib/verify-analysis.ts";
import { isGitSha } from "../../../lib/implement-analysis.ts";

type VerifySubgraphState = {
  role: string;
  prompt: string;
  cwd: string;
  operation_id: string;
  raw: string | null;
  repair_feedback: string | null;
  repair_attempts: number;
  envelope: any; // Envelope | null
  criteria: any[] | null;
  verified_commit_sha: string | null;
};

const FIXTURE_COMMIT_SHA = "abc123def4567890abc123def4567890abc123de";

// Valid verify envelope fixture (all criteria passed → verdict passed → T20).
const VALID_VERIFY_ENVELOPE = {
  operation_id: "op-verify-1",
  ticket_id: ".scratch/dsf-v0/issues/03",
  agent: "dsf-verify",
  status: "succeeded",
  proposed_state: "awaiting-human-decision",
  current_state_observed: "ready-for-verify",
  reason: "all acceptance criteria passed",
  output_artifacts: [{
    artifact_id: "verification-pass-001",
    type: "diff",
    uri: "verification/abc123",
    created_at: "2026-09-18T12:00:00Z",
  }],
  evidence_refs: [{ artifact_id: "verification-pass-001" }],
  warnings: [],
  errors: [],
  created_at: "2026-09-18T12:00:00Z",
  kind: "verify",
  verification_analysis: {
    commit_sha: FIXTURE_COMMIT_SHA,
    acceptance_criteria_results: [
      {
        criterion_id: "AC-001",
        status: "passed",
        evidence_refs: [{ artifact_id: "test-run-001" }],
        notes: "Typecheck passes",
      },
      {
        criterion_id: "AC-002",
        status: "passed",
        evidence_refs: [{ artifact_id: "test-run-002" }],
        notes: "Unit tests pass",
      },
    ],
    commands_run: ["npm run typecheck", "npm test"],
    environment: {
      operating_system: "linux",
      runtime_versions: { node: "22.0.0" },
      dependency_lock_hash: null,
    },
    result: "passed",
  },
};

function envelopeJson(overrides: Partial<typeof VALID_VERIFY_ENVELOPE> = {}): string {
  return JSON.stringify({ ...VALID_VERIFY_ENVELOPE, ...overrides });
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
      return {
        content: [{ type: "text", text }],
        finishReason: { unified: "stop" },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: [],
      };
    },
    async doStream() {
      const stream = new ReadableStream<{
        type: string;
        id?: string;
        delta?: string;
        finishReason?: { unified: "stop" };
        usage?: { inputTokens: { total: 1 }; outputTokens: { total: 1 } };
      }>({
        start(controller) {
          controller.enqueue({ type: "text-start", id: "t1" });
          const streamText = texts[calls.length] ?? "";
          controller.enqueue({ type: "text-delta", id: "t1", delta: streamText });
          controller.enqueue({ type: "text-end", id: "t1" });
          controller.enqueue({
            type: "finish",
            finishReason: { unified: "stop" },
            usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
          });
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

// ---- Test suite -------------------------------------------------------------

test("verify subgraph: plan → toolLoop → emit returns a valid verify envelope (all criteria passed)", async () => {
  const { model, calls } = makeQueueModel([
    envelopeJson({ operation_id: "op-plan-1" }),
    envelopeJson(VALID_VERIFY_ENVELOPE),
  ]);
  const graph = buildVerifySubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "verify",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-verify-1",
  }) as VerifySubgraphState;

  assert.ok(calls.length >= 2, `expected at least 2 calls, got ${calls.length}`);
  assert.notStrictEqual(result.envelope, null, "envelope must be present");
  assert.equal(result.envelope.kind, "verify");
  // Validate verification_analysis schema.
  const parseResult = VerificationAnalysisSchema.safeParse(result.envelope.verification_analysis);
  assert.ok(parseResult.success, `verification_analysis validation failed: ${parseResult.error}`);
  // commit_sha must be a valid git SHA.
  const sha = result.envelope.verification_analysis.commit_sha;
  assert.ok(typeof sha === "string" && sha.length >= 7 && sha.length <= 40);
  assert.ok(isGitSha(sha), "emitted commit_sha must pass isGitSha");
  // acceptance_criteria_results must be an array of valid statuses.
  const results = result.envelope.verification_analysis.acceptance_criteria_results;
  assert.ok(Array.isArray(results));
  for (const r of results) {
    assert.ok(
      (ACCEPTANCE_CRITERION_STATUSES as readonly string[]).includes(r.status),
      `criterion status must be one of ${ACCEPTANCE_CRITERION_STATUSES.join(" | ")}`,
    );
  }
  // Helpers from lib/verify-analysis.ts produce expected output.
  assert.equal(allCriteriaPassed(results), true);
  assert.equal(failingCriteria(results).length, 0);
  assert.equal(unverifiedCriteria(results).length, 0);
  assert.equal(formatFailingCriteria(results), "");
});

test("verify subgraph: repair - malformed envelope triggers one bounded retry and recovers", async () => {
  const { model, calls } = makeQueueModel([
    "", // plan
    "{ not valid json", // toolLoop attempt 1
    envelopeJson(VALID_VERIFY_ENVELOPE), // toolLoop attempt 2 — valid
  ]);
  const graph = buildVerifySubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "verify",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-verify-2",
  }) as VerifySubgraphState;

  assert.ok(calls.length >= 3, `expected at least 3 calls, got ${calls.length}`);
  assert.notStrictEqual(result.envelope, null);
  assert.equal(result.envelope.kind, "verify");
  // After successful emit, repair feedback should be null.
  assert.equal(result.repair_feedback, null);
});

test("verify subgraph: repair - missing per-criterion status triggers retry and recovers", async () => {
  // First emission has a criterion with status: "unknown" (wrong-typed).
  const invalidEnvelope = envelopeJson({
    verification_analysis: {
      ...VALID_VERIFY_ENVELOPE.verification_analysis,
      acceptance_criteria_results: [
        {
          criterion_id: "AC-001",
          status: "unknown", // invalid status
          evidence_refs: [],
          notes: "bad status",
        },
        {
          criterion_id: "AC-002",
          status: "passed",
          evidence_refs: [],
          notes: "ok",
        },
      ],
    },
  });
  const { model, calls } = makeQueueModel([
    "", // plan
    invalidEnvelope, // toolLoop attempt 1 — invalid status
    envelopeJson(VALID_VERIFY_ENVELOPE), // toolLoop attempt 2 — valid
  ]);
  const graph = buildVerifySubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "verify",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-verify-3",
  }) as VerifySubgraphState;

  assert.ok(calls.length >= 3, `expected at least 3 calls, got ${calls.length}`);
  assert.notStrictEqual(result.envelope, null);
  assert.equal(result.envelope.kind, "verify");
  // Final envelope criteria should all have valid statuses.
  const results = result.envelope.verification_analysis.acceptance_criteria_results;
  for (const r of results) {
    assert.ok(
      (ACCEPTANCE_CRITERION_STATUSES as readonly string[]).includes(r.status),
      `criterion status must be one of ${ACCEPTANCE_CRITERION_STATUSES.join(" | ")}`,
    );
  }
});

test("verify subgraph: repair - result/criteria regression triggers retry (passed with failed criterion)", async () => {
  const invalidEnvelope = envelopeJson({
    verification_analysis: {
      ...VALID_VERIFY_ENVELOPE.verification_analysis,
      acceptance_criteria_results: [
        {
          criterion_id: "AC-001",
          status: "passed",
          evidence_refs: [],
          notes: "ok",
        },
        {
          criterion_id: "AC-002",
          status: "failed",
          evidence_refs: [],
          notes: "broken",
        },
      ],
      result: "passed", // regression: passed verdict with failed criterion
    },
  });
  const { model, calls } = makeQueueModel([
    "", // plan
    invalidEnvelope, // toolLoop attempt 1 — passed verdict with failed criterion
    envelopeJson(VALID_VERIFY_ENVELOPE), // toolLoop attempt 2 — valid
  ]);
  const graph = buildVerifySubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "verify",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-verify-4",
  }) as VerifySubgraphState;

  assert.ok(calls.length >= 3, `expected at least 3 calls, got ${calls.length}`);
  assert.notStrictEqual(result.envelope, null);
  assert.equal(result.envelope.kind, "verify");
  const results = result.envelope.verification_analysis.acceptance_criteria_results;
  // Final envelope should have all-passed criteria matching the "passed" verdict.
  assert.equal(allCriteriaPassed(results), true, "after retry, allCriteriaPassed should be true");
});

test("verify subgraph: give_up - exceeding the repair budget emits blocked", async () => {
  const badJson = "{ definitely not an envelope }";
  const { model, calls } = makeQueueModel([
    badJson, // plan (call 1)
    badJson, // toolLoop attempt 1 (call 2)
    badJson, // toolLoop attempt 2 (call 3)
    badJson, // toolLoop attempt 3 (call 4)
  ]);
  const graph = buildVerifySubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "verify",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-verify-5",
  }) as VerifySubgraphState;

  assert.equal(calls.length, 4, "expected plan + 3 toolLoop calls");
  assert.notStrictEqual(result.envelope, null);
  assert.equal(result.envelope.kind, "verify");
  // Refusal envelope uses blocked verdict with status=blocked criterion.
  assert.equal(result.envelope.verification_analysis.result, "blocked");
  const refusalCriteria = result.envelope.verification_analysis.acceptance_criteria_results;
  assert.ok(Array.isArray(refusalCriteria) && refusalCriteria.length > 0);
  assert.equal(refusalCriteria[0].status, "blocked");
});

test("verify subgraph: runAgent({role:'verify', model}) routing returns Envelope (kind verify)", async () => {
  const { model, calls } = makeQueueModel([
    "",
    envelopeJson(VALID_VERIFY_ENVELOPE),
  ]);
  const envelope = await runAgent({
    role: "verify",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
    model,
  });
  assert.ok(calls.length >= 2, `expected at least 2 calls, got ${calls.length}`);
  assert.notStrictEqual(envelope, null);
  assert.equal(envelope.kind, "verify");
});

test("verify subgraph: failed result with failing criteria — formatFailingCriteria returns named entries", async () => {
  const failedEnvelope = envelopeJson({
    verification_analysis: {
      ...VALID_VERIFY_ENVELOPE.verification_analysis,
      acceptance_criteria_results: [
        {
          criterion_id: "AC-001",
          status: "passed",
          evidence_refs: [],
          notes: "ok",
        },
        {
          criterion_id: "AC-002",
          status: "failed",
          evidence_refs: [],
          notes: "typecheck error in module X",
        },
      ],
      result: "failed",
    },
  });
  const { model } = makeQueueModel([
    "",
    failedEnvelope,
  ]);
  const graph = buildVerifySubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "verify",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-verify-6",
  }) as VerifySubgraphState;

  assert.notStrictEqual(result.envelope, null);
  assert.equal(result.envelope.kind, "verify");
  const results = result.envelope.verification_analysis.acceptance_criteria_results;
  assert.equal(allCriteriaPassed(results), false);
  assert.equal(failingCriteria(results).length, 1);
  assert.equal(failingCriteria(results)[0]?.criterion_id, "AC-002");
  const formatted = formatFailingCriteria(results);
  assert.match(formatted, /AC-002/);
  assert.match(formatted, /typecheck error in module X/);
});

test("verify subgraph: blocked result with unverified criteria — unverifiedCriteria returns the not_run/blocked entries", async () => {
  const blockedEnvelope = envelopeJson({
    verification_analysis: {
      ...VALID_VERIFY_ENVELOPE.verification_analysis,
      acceptance_criteria_results: [
        {
          criterion_id: "AC-001",
          status: "blocked",
          evidence_refs: [],
          notes: "missing dependency",
        },
        {
          criterion_id: "AC-002",
          status: "not_run",
          evidence_refs: [],
          notes: "env down",
        },
      ],
      result: "blocked",
    },
  });
  const { model } = makeQueueModel([
    "",
    blockedEnvelope,
  ]);
  const graph = buildVerifySubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "verify",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-verify-7",
  }) as VerifySubgraphState;

  assert.notStrictEqual(result.envelope, null);
  assert.equal(result.envelope.kind, "verify");
  const results = result.envelope.verification_analysis.acceptance_criteria_results;
  assert.equal(allCriteriaPassed(results), false);
  const unverified = unverifiedCriteria(results);
  assert.equal(unverified.length, 2);
  const ids = unverified.map((r) => r.criterion_id).sort();
  assert.deepEqual(ids, ["AC-001", "AC-002"]);
});
