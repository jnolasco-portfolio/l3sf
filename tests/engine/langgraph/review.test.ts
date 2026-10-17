// Review subgraph tests (ticket 07). Direct subgraph invocation with stub models
// validates the two-phase skeleton (tool-loop → emit), typed-envelope production via
// Output.object({ schema: DispatchEnvelopeSchema }), the post-parse review contract
// (approved ⇒ no blocking findings, changes_requested ⇒ ≥1 blocking), rejection of
// malformed / wrong-kind emissions (the tool-phase repair/give-up loop was removed),
// and dispatch routing. The fixture test drives a real git repo in a tempdir.
import { test } from "node:test";
import assert from "node:assert/strict";

import { buildReviewSubgraph } from "../../../lib/engine/langgraph/subgraphs/review.ts";
import { ReviewAnalysisSchema } from "../../../lib/engine/envelope.ts";
import { AiError } from "../../../lib/ai/errors.ts";
import { runAgent } from "../../../lib/engine/dispatch.ts";
import { isGitSha } from "../../../lib/implement-analysis.ts";
import { buildReviewAnalysis, validateReviewAnalysis } from "../../../lib/review-analysis.ts";

type ReviewSubgraphState = {
  role: string;
  prompt: string;
  cwd: string;
  operation_id: string;
  envelope: any; // DispatchEnvelope | null
};

// Valid review envelope fixture (mirrors tests/engine/dispatch.test.ts fixture)
const VALID_REVIEW_ENVELOPE = {
  operation_id: "op-004",
  ticket_id: ".scratch/engine-inversion/issues/04-review-test.md",
  agent: "dsf-review",
  status: "succeeded",
  proposed_state: "ready-for-verify",
  current_state_observed: "ready-for-review",
  reason: "valid review with zero blocking findings",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2026-09-18T12:00:00Z",
  kind: "review",
  review_analysis: {
    result: "approved",
    reviewed_commit_sha: "abc123def4567890abc123def4567890abc123de",
    findings: [
      {
        finding_id: "FIND-001",
        dimension: "correctness",
        severity: "informational",
        file: "src/main.ts",
        location: "10:5",
        description: "variable naming could be improved",
        impact: "low",
        recommendation: "rename `tmp` to `result`",
      },
    ],
    reason: "Implementation is correct and follows best practices",
  },
};

function envelopeJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...VALID_REVIEW_ENVELOPE, ...overrides });
}

// A structurally valid envelope that violates the review contract (approved
// with a blocking finding). It passes DispatchEnvelopeSchema but must be
// rejected by the post-parse contract validator in the toolLoop node.
function approvedWithBlockingEnvelope(): string {
  return envelopeJson({
    review_analysis: {
      ...VALID_REVIEW_ENVELOPE.review_analysis,
      result: "approved",
      findings: [
        {
          finding_id: "FIND-BAD",
          dimension: "correctness",
          severity: "blocking",
          file: "src/main.ts",
          location: "1:1",
          description: "this is a blocking finding",
          impact: "high",
          recommendation: "fix this issue",
        },
      ],
    },
  });
}

// changes_requested without a blocking finding also violates the contract.
function changesRequestedWithoutBlockingEnvelope(): string {
  return envelopeJson({
    review_analysis: {
      ...VALID_REVIEW_ENVELOPE.review_analysis,
      result: "changes_requested",
      findings: [
        {
          finding_id: "FIND-INFO",
          dimension: "documentation",
          severity: "informational",
          file: "src/util.ts",
          location: "20:1",
          description: "add more docs",
          impact: "low",
          recommendation: "add documentation",
        },
      ],
    },
  });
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
          const streamText = texts[callsForStream.length] ?? "";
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

test("review subgraph: tool-loop → emit returns a valid review envelope with findings", async () => {
  const { model, calls } = makeQueueModel([envelopeJson()]);
  const graph = buildReviewSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "review",
    prompt: "- ticket_path: .scratch/engine-inversion/issues/04-review-test.md\n- current_state: ready-for-review",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-review-1",
  }) as ReviewSubgraphState;

  assert.equal(calls.length, 2, "expected one tool-phase call and one parse-phase call");
  assert.notStrictEqual(result.envelope, null, "envelope must be present");
  assert.equal(result.envelope.kind, "review");
  assert.equal(result.envelope.operation_id, "op-004");
  assert.equal(result.envelope.proposed_state, "ready-for-verify");
  assert.equal(result.envelope.current_state_observed, "ready-for-review");
  const parseResult = ReviewAnalysisSchema.safeParse(result.envelope.review_analysis);
  assert.ok(parseResult.success, `review_analysis validation failed: ${parseResult.error}`);
  const sha = result.envelope.review_analysis.reviewed_commit_sha;
  assert.ok(isGitSha(sha), "emitted reviewed_commit_sha must pass isGitSha validation");
  const findings = result.envelope.review_analysis.findings;
  assert.ok(Array.isArray(findings));
  assert.equal(findings.length, 1);
});

test("review subgraph: malformed emission is rejected (repair loop removed)", async () => {
  const badJson = "{ definitely not an envelope }";
  const { model } = makeQueueModel([badJson]);
  const graph = buildReviewSubgraph({ model, retryDelayMs: 0 });

  await assert.rejects(
    graph.invoke({
      role: "review",
      prompt: "- ticket_path: .scratch/engine-inversion/issues/04-review-test.md\n- current_state: ready-for-review",
      cwd: "/tmp/dsf-sandbox",
      operation_id: "op-review-2",
    }),
    /No object generated/,
    "malformed model output must reject the dispatch (no silent repair)",
  );
});

test("review subgraph: approved with a blocking finding is rejected by the review contract", async () => {
  // Passes DispatchEnvelopeSchema but violates the post-parse contract check
  // in the toolLoop node (validateReviewAnalysis).
  const { model } = makeQueueModel([approvedWithBlockingEnvelope()]);
  const graph = buildReviewSubgraph({ model, retryDelayMs: 0 });

  await assert.rejects(
    graph.invoke({
      role: "review",
      prompt: "- ticket_path: .scratch/engine-inversion/issues/04-review-test.md\n- current_state: ready-for-review",
      cwd: "/tmp/dsf-sandbox",
      operation_id: "op-review-3",
    }),
    /review envelope failed the review contract/,
  );
});

test("review subgraph: changes_requested without a blocking finding is rejected by the review contract", async () => {
  const { model } = makeQueueModel([changesRequestedWithoutBlockingEnvelope()]);
  const graph = buildReviewSubgraph({ model, retryDelayMs: 0 });

  await assert.rejects(
    graph.invoke({
      role: "review",
      prompt: "- ticket_path: .scratch/engine-inversion/issues/04-review-test.md\n- current_state: ready-for-review",
      cwd: "/tmp/dsf-sandbox",
      operation_id: "op-review-4",
    }),
    /review envelope failed the review contract/,
  );
});

test("review subgraph: a non-review envelope is rejected at the parse phase (flat arm schema)", async () => {
  // The two-phase loop (ADR-0026) hands the model the flat per-role
  // ReviewEnvelopeSchema in the parse phase. A triage-kind envelope violates the
  // kind literal at parse and the subgraph throws NoObjectGeneratedError
  // — no kind auto-correct, no silent repair. The dispatch refuses.
  const triageEnvelope = {
    ...VALID_REVIEW_ENVELOPE,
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
  const graph = buildReviewSubgraph({ model, retryDelayMs: 0 });

  await assert.rejects(
    graph.invoke({
      role: "review",
      prompt: "- ticket_path: .scratch/engine-inversion/issues/04-review-test.md\n- current_state: ready-for-review",
      cwd: "/tmp/dsf-sandbox",
      operation_id: "op-review-5",
    }),
    /No object generated/,
    "wrong-kind envelope must fail the parse phase against the flat ReviewEnvelopeSchema",
  );
});

test("review subgraph: failed status is auto-corrected to succeeded and advances proposed_state", async () => {
  // A "failed" status can only transition to ready-to-implement or needs-info
  // and blocks advancement; the toolLoop auto-corrects it for the review role
  // (and re-points an awaiting-human-decision proposal to ready-for-verify).
  const { model } = makeQueueModel([envelopeJson({ status: "failed", proposed_state: "awaiting-human-decision" })]);
  const graph = buildReviewSubgraph({ model, retryDelayMs: 0 });

  const result = await graph.invoke({
    role: "review",
    prompt: "- ticket_path: .scratch/engine-inversion/issues/04-review-test.md\n- current_state: ready-for-review",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-review-6",
  }) as ReviewSubgraphState;

  assert.notStrictEqual(result.envelope, null);
  assert.equal(result.envelope.status, "succeeded", "failed status should be auto-corrected to succeeded");
  assert.equal(result.envelope.proposed_state, "ready-for-verify", "awaiting-human-decision proposal should advance to ready-for-verify");
});

test("review subgraph: missing review_analysis fallback output satisfies the review contract", async () => {
  // The stub harness cannot reach the missing-review_analysis auto-correct
  // branch: Output.object's zod pass rejects a review envelope without a valid
  // review_analysis before the toolLoop node runs. The branch only fires under
  // gateway compatibility mode (observed on ticket 05: "$: review_analysis
  // must be an object"). Assert the fallback itself is contract-valid instead,
  // so a corrected envelope always advances.
  const fallback = buildReviewAnalysis({
    result: "approved",
    reviewed_commit_sha: "abc1234",
    findings: [],
    reason: "auto-corrected fallback (no review_analysis provided)",
  });
  assert.ok(isGitSha(fallback.reviewed_commit_sha), "fallback SHA must pass isGitSha");
  const check = validateReviewAnalysis(fallback);
  if (!check.ok) {
    assert.fail(`fallback review_analysis must validate: ${JSON.stringify(check.issues)}`);
  }
});

// Regression: a transient model failure inside the tool loop is retried with
// backoff rather than surfacing to the caller. `retryDelayMs: 0` keeps the
// backoff sleep at zero so the assertion stays on the call count, not wall
// clock.
test("review subgraph: transient retry - TIMEOUT inside tool loop retries with backoff (fast path)", async () => {
  const { model, callCount } = makeThrowingModel({
    failCalls: 1,
    thenText: envelopeJson(),
    error: new AiError("TIMEOUT", "upstream timed out"),
  });
  const graph = buildReviewSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "review",
    prompt: "- ticket_path: .scratch/engine-inversion/issues/04-review-test.md\n- current_state: ready-for-review",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-review-6",
  }) as ReviewSubgraphState;

  assert.notStrictEqual(result.envelope, null);
  assert.ok(callCount() >= 2, "expected at least 2 model calls (retry after TIMEOUT)");
  assert.equal(result.envelope.kind, "review");
  assert.equal(result.envelope.proposed_state, "ready-for-verify");
});

test("review subgraph: transient retry - RATE_LIMITED inside tool loop retries with backoff (fast path)", async () => {
  const { model, callCount } = makeThrowingModel({
    failCalls: 1,
    thenText: envelopeJson(),
    error: new AiError("RATE_LIMITED", "rate limit exceeded"),
  });
  const graph = buildReviewSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "review",
    prompt: "- ticket_path: .scratch/engine-inversion/issues/04-review-test.md\n- current_state: ready-for-review",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-review-7",
  }) as ReviewSubgraphState;

  assert.notStrictEqual(result.envelope, null);
  assert.ok(callCount() >= 2, "expected at least 2 model calls (retry after RATE_LIMITED)");
  assert.equal(result.envelope.kind, "review");
  assert.equal(result.envelope.proposed_state, "ready-for-verify");
});

test("review subgraph: runAgent({role:'review', model}) routing returns Envelope (kind review)", async () => {
  const { model, calls } = makeQueueModel([envelopeJson()]);
  const envelope = await runAgent({
    role: "review",
    prompt: "- ticket_path: .scratch/engine-inversion/issues/04-review-test.md\n- current_state: ready-for-review",
    model,
  });
  assert.equal(calls.length, 2, "expected one tool-phase call and one parse-phase call");
  assert.notStrictEqual(envelope, null);
  assert.equal(envelope.kind, "review");
  assert.equal(envelope.operation_id, "op-004");
  assert.equal(envelope.proposed_state, "ready-for-verify");
});

// Test with real git repo fixture (optional for ticket 07 — but nice to have).
test("review subgraph: real git repo fixture — emits valid findings envelope", async () => {
  const tmpdirFn = (await import("node:os")).tmpdir;
  const { mkdtempSync, rmSync, writeFileSync, mkdirSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { execSync } = await import("node:child_process");
  const repoDir = mkdtempSync(join(tmpdirFn(), "dsf-review-test-"));
  try {
    execSync("git init", { cwd: repoDir, stdio: "ignore" });
    execSync("git config user.email 'test@example.com'", { cwd: repoDir, stdio: "ignore" });
    execSync("git config user.name 'Test User'", { cwd: repoDir, stdio: "ignore" });
    writeFileSync(join(repoDir, "README.md"), "# Test Repo\n");
    execSync("git add README.md", { cwd: repoDir, stdio: "ignore" });
    execSync("git commit -m 'initial commit'", { cwd: repoDir, stdio: "ignore" });

    const srcDir = join(repoDir, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(join(srcDir, "buggy.js"), "function add(a, b) {\n  return a - b; // BUG: should be a + b\n}\n");
    execSync("git add src/buggy.js", { cwd: repoDir, stdio: "ignore" });
    execSync("git commit -m 'feat: add buggy add function'", { cwd: repoDir, stdio: "ignore" });

    const { model, calls } = makeQueueModel([envelopeJson()]);
    const graph = buildReviewSubgraph({ model, retryDelayMs: 0 });
    const result = await graph.invoke({
      role: "review",
      prompt: `- ticket_path: .scratch/test/issues/01.md\n- current_state: ready-for-review`,
      cwd: repoDir,
      operation_id: "op-review-fixture",
    }) as ReviewSubgraphState;

    assert.equal(calls.length, 2, "expected one tool-phase call and one parse-phase call");
    assert.notStrictEqual(result.envelope, null);
    assert.equal(result.envelope.kind, "review");
    const sha = result.envelope.review_analysis.reviewed_commit_sha;
    assert.ok(isGitSha(sha), "emitted reviewed_commit_sha must pass isGitSha validation");
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});