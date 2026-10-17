// Verify subgraph tests (ticket 08). Direct subgraph invocation with stub models
// validates the two-phase skeleton (tool-loop → emit), typed-envelope production via
// Output.object({ schema: DispatchEnvelopeSchema }), the post-parse verification
// contract (passed ⇒ every criterion passed; failed ⇒ ≥1 failed; blocked ⇒ no
// failed and ≥1 not_run/blocked), rejection of malformed / wrong-kind emissions
// (the tool-phase repair/give-up loop was removed), and dispatch routing.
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
  envelope: any; // DispatchEnvelope | null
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

function envelopeJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...VALID_VERIFY_ENVELOPE, ...overrides });
}

function allPassedWithCriteria(criteria: readonly unknown[]): string {
  return envelopeJson({
    verification_analysis: {
      ...VALID_VERIFY_ENVELOPE.verification_analysis,
      acceptance_criteria_results: criteria,
    },
  });
}

const PASSED_CRITERION_AC001 = {
  criterion_id: "AC-001",
  status: "passed",
  evidence_refs: [],
  notes: "ok",
};

const FAILED_CRITERION = {
  criterion_id: "AC-002",
  status: "failed",
  evidence_refs: [],
  notes: "typecheck error in module X",
};

const BLOCKED_CRITERION = {
  criterion_id: "AC-001",
  status: "blocked",
  evidence_refs: [],
  notes: "missing dependency",
};

const NOT_RUN_CRITERION = {
  criterion_id: "AC-002",
  status: "not_run",
  evidence_refs: [],
  notes: "env down",
};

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
      return {
        content: [{ type: "text", text: opts.thenText }],
        finishReason: { unified: "stop" },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: [],
      };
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

test("verify subgraph: tool-loop → emit returns a valid verify envelope (all criteria passed)", async () => {
  const { model, calls } = makeQueueModel([envelopeJson()]);
  const graph = buildVerifySubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "verify",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-verify-1",
  }) as VerifySubgraphState;

  assert.equal(calls.length, 2, "expected one tool-phase call and one parse-phase call");
  assert.notStrictEqual(result.envelope, null, "envelope must be present");
  assert.equal(result.envelope.kind, "verify");
  const parseResult = VerificationAnalysisSchema.safeParse(result.envelope.verification_analysis);
  assert.ok(parseResult.success, `verification_analysis validation failed: ${parseResult.error}`);
  const sha = result.envelope.verification_analysis.commit_sha;
  assert.ok(isGitSha(sha), "emitted commit_sha must pass isGitSha");
  const results = result.envelope.verification_analysis.acceptance_criteria_results;
  assert.ok(Array.isArray(results));
  for (const r of results) {
    assert.ok(
      (ACCEPTANCE_CRITERION_STATUSES as readonly string[]).includes(r.status),
      `criterion status must be one of ${ACCEPTANCE_CRITERION_STATUSES.join(" | ")}`,
    );
  }
  assert.equal(allCriteriaPassed(results), true);
  assert.equal(failingCriteria(results).length, 0);
  assert.equal(unverifiedCriteria(results).length, 0);
  assert.equal(formatFailingCriteria(results), "");
});

test("verify subgraph: malformed emission is rejected (no silent repair on persistent failure)", async () => {
  // QA r3 F2 regression: the corrective round the role prompt now declares
  // fires once on `NoObjectGeneratedError`. A model that keeps emitting
  // garbage (the queue model reuses its last text on every call) still
  // surfaces the parse failure, so the dispatch refuses as before.
  const badJson = "{ definitely not an envelope }";
  const { model } = makeQueueModel([badJson]);
  const graph = buildVerifySubgraph({ model, retryDelayMs: 0 });

  await assert.rejects(
    graph.invoke({
      role: "verify",
      prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
      cwd: "/tmp/dsf-sandbox",
      operation_id: "op-verify-2",
    }),
    /No object generated/,
    "persistent parse failure must reject the dispatch (corrective round is a single retry)",
  );
});

test("verify subgraph: an out-of-union criterion status is rejected by the schema", async () => {
  // Valid JSON with a criterion status ("unknown") outside the canonical union;
  // Output.object's schema pass rejects it.
  const { model } = makeQueueModel([
    allPassedWithCriteria([
      { criterion_id: "AC-001", status: "unknown", evidence_refs: [], notes: "bad status" },
      { criterion_id: "AC-002", status: "passed", evidence_refs: [], notes: "ok" },
    ]),
  ]);
  const graph = buildVerifySubgraph({ model, retryDelayMs: 0 });

  await assert.rejects(
    graph.invoke({
      role: "verify",
      prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
      cwd: "/tmp/dsf-sandbox",
      operation_id: "op-verify-3",
    }),
    /No object generated/,
  );
});

test("verify subgraph: passed verdict with a failed criterion is rejected by the verification contract", async () => {
  // Structurally valid but violates the post-parse contract check in the
  // toolLoop node (validateVerificationAnalysis).
  const { model } = makeQueueModel([
    allPassedWithCriteria([PASSED_CRITERION_AC001, FAILED_CRITERION]),
  ]);
  const graph = buildVerifySubgraph({ model, retryDelayMs: 0 });

  await assert.rejects(
    graph.invoke({
      role: "verify",
      prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
      cwd: "/tmp/dsf-sandbox",
      operation_id: "op-verify-4",
    }),
    /verify envelope failed the verification contract/,
  );
});

test("verify subgraph: a non-verify envelope is rejected at the parse phase (flat arm schema)", async () => {
  // The two-phase loop (ADR-0026) hands the model the flat per-role
  // VerifyEnvelopeSchema in the parse phase. A triage-kind envelope violates the
  // kind literal at parse and the subgraph throws NoObjectGeneratedError
  // — no kind auto-correct, no silent repair. The dispatch refuses.
  const triageEnvelope = {
    ...VALID_VERIFY_ENVELOPE,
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
      body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
    },
  };
  const { model } = makeQueueModel([JSON.stringify(triageEnvelope)]);
  const graph = buildVerifySubgraph({ model, retryDelayMs: 0 });

  await assert.rejects(
    graph.invoke({
      role: "verify",
      prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
      cwd: "/tmp/dsf-sandbox",
      operation_id: "op-verify-5",
    }),
    /No object generated/,
    "wrong-kind envelope must fail the parse phase against the flat VerifyEnvelopeSchema",
  );
});

// Regression: a transient model failure inside the tool loop is retried with
// backoff rather than surfacing to the caller. `retryDelayMs: 0` keeps the
// backoff sleep at zero so the assertion stays on the call count, not wall
// clock.
test("verify subgraph: transient retry - TIMEOUT inside tool loop retries with backoff (fast path)", async () => {
  const { model, callCount } = makeThrowingModel({
    failCalls: 1,
    thenText: envelopeJson(),
    error: new AiError("TIMEOUT", "upstream timed out"),
  });
  const graph = buildVerifySubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "verify",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-verify-6",
  }) as VerifySubgraphState;

  assert.notStrictEqual(result.envelope, null);
  assert.ok(callCount() >= 2, "expected at least 2 model calls (retry after TIMEOUT)");
  assert.equal(result.envelope.kind, "verify");
});

test("verify subgraph: transient retry - RATE_LIMITED inside tool loop retries with backoff (fast path)", async () => {
  const { model, callCount } = makeThrowingModel({
    failCalls: 1,
    thenText: envelopeJson(),
    error: new AiError("RATE_LIMITED", "rate limit exceeded"),
  });
  const graph = buildVerifySubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "verify",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-verify-7",
  }) as VerifySubgraphState;

  assert.notStrictEqual(result.envelope, null);
  assert.ok(callCount() >= 2, "expected at least 2 model calls (retry after RATE_LIMITED)");
  assert.equal(result.envelope.kind, "verify");
});

test("verify subgraph: runAgent({role:'verify', model}) routing returns Envelope (kind verify)", async () => {
  const { model, calls } = makeQueueModel([envelopeJson()]);
  const envelope = await runAgent({
    role: "verify",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
    model,
  });
  assert.equal(calls.length, 2, "expected one tool-phase call and one parse-phase call");
  assert.notStrictEqual(envelope, null);
  assert.equal(envelope.kind, "verify");
  assert.equal(envelope.operation_id, "op-verify-1");
});

// QA r3 F2 regression: same pattern as the implement corrective test. A
// parse-phase failure recovers on the corrective round when the role
// prompt declares a `## Corrective prompt` section.
test("verify subgraph: a parse-phase failure recovers on the corrective round", async () => {
  const { readFileSync } = await import("node:fs");
  const rolePrompt = readFileSync(
    new URL(
      "../../../lib/engine/langgraph/prompts/dsf-verify.md",
      import.meta.url,
    ),
    "utf8",
  );
  const promptWithContext =
    rolePrompt +
    "\n\n## Phase-1 user prompt\n\n- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify\n";
  const { model, calls } = makeQueueModel([
    "{ the tool phase sees this, has no tool to call, loop ends }",
    "{ definitely not an envelope }",
    envelopeJson(),
  ]);
  const graph = buildVerifySubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "verify",
    prompt: promptWithContext,
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-verify-recover",
  }) as VerifySubgraphState;

  assert.equal(
    calls.length,
    3,
    `expected one tool-phase call, one failed parse-phase call, and one corrective parse-phase call; got calls: ${JSON.stringify(calls)}`,
  );
  assert.notStrictEqual(result.envelope, null, "envelope must be present after the corrective round");
  assert.equal(result.envelope.kind, "verify");
});

test("verify subgraph: failed result with failing criteria — formatFailingCriteria returns named entries", async () => {
  const failedEnvelope = envelopeJson({
    verification_analysis: {
      ...VALID_VERIFY_ENVELOPE.verification_analysis,
      acceptance_criteria_results: [PASSED_CRITERION_AC001, FAILED_CRITERION],
      result: "failed",
    },
  });
  const { model } = makeQueueModel([failedEnvelope]);
  const graph = buildVerifySubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "verify",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-verify-8",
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
      acceptance_criteria_results: [BLOCKED_CRITERION, NOT_RUN_CRITERION],
      result: "blocked",
    },
  });
  const { model } = makeQueueModel([blockedEnvelope]);
  const graph = buildVerifySubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "verify",
    prompt: "- ticket_path: .scratch/dsf-v0/issues/03\n- current_state: ready-for-verify",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-verify-9",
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