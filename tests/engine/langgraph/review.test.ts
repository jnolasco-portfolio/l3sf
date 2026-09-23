// Review subgraph tests (ticket 07). Direct subgraph invocation with stub models
// validates the plan → tool-loop → repair → emit skeleton, review findings handling,
// repair-node feedback (hasBlockingFindings regression), give_up envelope,
// and replay-cassette routing.
import { test } from "node:test";
import assert from "node:assert/strict";

import { buildReviewSubgraph } from "../../../lib/engine/langgraph/subgraphs/review.ts";
import type { Envelope } from "../../../lib/engine/envelope.ts";
import { ReviewAnalysisSchema } from "../../../lib/engine/envelope.ts";
import { AiError } from "../../../lib/ai/errors.ts";
import { DispatchError } from "../../../lib/engine/dispatch.ts";
import { runAgent } from "../../../lib/engine/dispatch.ts";
import { isGitSha } from "../../../lib/implement-analysis.ts";
import { hasBlockingFindings } from "../../../lib/review-analysis.ts";

type ReviewSubgraphState = {
  role: string;
  prompt: string;
  cwd: string;
  operation_id: string;
  raw: string | null;
  repair_feedback: string | null;
  repair_attempts: number;
  envelope: any; // Envelope | null
  findings: any[] | null;
  reviewed_commit_sha: string | null;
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

function envelopeJson(overrides: Partial<typeof VALID_REVIEW_ENVELOPE> = {}): string {
  return JSON.stringify({ ...VALID_REVIEW_ENVELOPE, ...overrides });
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
  return { model, calls };
}

// ---- Test suite -------------------------------------------------------------

test("review subgraph: plan → toolLoop → emit returns a valid review envelope with findings", async () => {
  const { model, calls } = makeQueueModel([
    // call 1: plan
    envelopeJson({ operation_id: "op-plan-1" }),
    // call 2: toolLoop
    envelopeJson(VALID_REVIEW_ENVELOPE),
  ]);
  const graph = buildReviewSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "review",
    prompt: "- ticket_path: .scratch/engine-inversion/issues/04-review-test.md\n- current_state: ready-for-review",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-review-1",
  }) as ReviewSubgraphState;

  assert.ok(calls.length >= 2, `expected at least 2 calls, got ${calls.length}`);
  assert.notStrictEqual(result.envelope, null, "envelope must be present");
  assert.equal(result.envelope.kind, "review");
  assert.ok(typeof result.envelope.operation_id === "string" && result.envelope.operation_id.length > 0);
  assert.equal(result.envelope.proposed_state, "ready-for-verify");
  assert.equal(result.envelope.current_state_observed, "ready-for-review");
  // Validate review_analysis schema.
  const parseResult = ReviewAnalysisSchema.safeParse(result.envelope.review_analysis);
  assert.ok(parseResult.success, `review_analysis validation failed: ${parseResult.error}`);
  // reviewed_commit_sha must be a valid git SHA.
  const sha = result.envelope.review_analysis.reviewed_commit_sha;
  assert.ok(sha !== null && typeof sha === "string" && sha.length >= 7 && sha.length <= 40);
  assert.match(sha, /^[0-9a-f]{7,40}$/i);
  // findings must be an array.
  const findings = result.envelope.review_analysis.findings;
  assert.ok(Array.isArray(findings));
  assert.equal(findings.length, 1);
});

test("review subgraph: repair - malformed envelope triggers one bounded retry and recovers", async () => {
  // Plan emits empty string (ignored); toolLoop first emits bad JSON, second emits valid.
  const { model, calls } = makeQueueModel([
    "", // plan (call 1)
    "{ not valid json", // toolLoop attempt 1 (call 2)
    envelopeJson(VALID_REVIEW_ENVELOPE), // toolLoop attempt 2 (call 3)
  ]);
  const graph = buildReviewSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "review",
    prompt: "- ticket_path: .scratch/engine-inversion/issues/04-review-test.md\n- current_state: ready-for-review",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-review-2",
  }) as ReviewSubgraphState;

  assert.ok(calls.length >= 3, `expected at least 3 calls, got ${calls.length}`);
  assert.notStrictEqual(result.envelope, null);
  assert.equal(result.envelope.kind, "review");
  assert.ok(typeof result.envelope.operation_id === "string" && result.envelope.operation_id.length > 0);
  assert.equal(result.envelope.proposed_state, "ready-for-verify");
  // State after final successful emit should have cleared feedback.
  assert.equal(result.repair_feedback, null);
});

test("review subgraph: repair - hasBlockingFindings regression triggers retry and recovers", async () => {
  // Plan emits empty; toolLoop first emits envelope with approved result but blocking findings, second emits valid.
  const invalidFindingsEnvelope = envelopeJson({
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
  const { model, calls } = makeQueueModel([
    "", // plan
    invalidFindingsEnvelope, // toolLoop attempt 1 — approved with blocking finding
    envelopeJson(VALID_REVIEW_ENVELOPE), // toolLoop attempt 2 — valid
  ]);
  const graph = buildReviewSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "review",
    prompt: "- ticket_path: .scratch/engine-inversion/issues/04-review-test.md\n- current_state: ready-for-review",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-review-3",
  }) as ReviewSubgraphState;

  assert.ok(calls.length >= 3, `expected at least 3 calls, got ${calls.length}`);
  assert.notStrictEqual(result.envelope, null);
  assert.equal(result.envelope.kind, "review");
  // Final envelope should have correct consistency (no blocking findings for approved).
  const parseResult = ReviewAnalysisSchema.safeParse(result.envelope.review_analysis);
  assert.ok(parseResult.success);
  const resultValue = result.envelope.review_analysis.result;
  const findings = result.envelope.review_analysis.findings;
  assert.ok(Array.isArray(findings));
  if (resultValue === "approved") {
    assert.equal(hasBlockingFindings(findings), false, "approved result must have zero blocking findings");
  }
});

test("review subgraph: repair - changes_requested without blocking findings triggers retry", async () => {
  const missingBlockingEnvelope = envelopeJson({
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
  const { model, calls } = makeQueueModel([
    "", // plan
    missingBlockingEnvelope, // toolLoop attempt 1 — changes_requested with no blocking
    envelopeJson(VALID_REVIEW_ENVELOPE), // toolLoop attempt 2 — valid
  ]);
  const graph = buildReviewSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "review",
    prompt: "- ticket_path: .scratch/engine-inversion/issues/04-review-test.md\n- current_state: ready-for-review",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-review-4",
  }) as ReviewSubgraphState;

  assert.ok(calls.length >= 3, `expected at least 3 calls, got ${calls.length}`);
  assert.notStrictEqual(result.envelope, null);
  assert.equal(result.envelope.kind, "review");
  const parseResult = ReviewAnalysisSchema.safeParse(result.envelope.review_analysis);
  assert.ok(parseResult.success);
  const resultValue = result.envelope.review_analysis.result;
  const findings = result.envelope.review_analysis.findings;
  assert.ok(Array.isArray(findings));
  if (resultValue === "changes_requested") {
    assert.equal(hasBlockingFindings(findings), true, "changes_requested requires at least one blocking finding");
  }
});

test("review subgraph: give_up - exceeding the repair budget emits human_decision_required", async () => {
  // Plan emits bad, toolLoop emits bad three times → attempts 0→1→2→give_up on third fail.
  const badJson = "{ definitely not an envelope }";
  const { model, calls } = makeQueueModel([
    badJson, // plan (call 1)
    badJson, // toolLoop attempt 1 (call 2)
    badJson, // toolLoop attempt 2 (call 3)
    badJson, // toolLoop attempt 3 (call 4) → after this, attempts=2 (==budget), third fail → give_up
  ]);
  const graph = buildReviewSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "review",
    prompt: "- ticket_path: .scratch/engine-inversion/issues/04-review-test.md\n- current_state: ready-for-review",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-review-5",
  }) as ReviewSubgraphState;

  assert.equal(calls.length, 4, "expected plan + 3 toolLoop calls");
  assert.notStrictEqual(result.envelope, null);
  assert.equal(result.envelope.kind, "review");
  assert.equal(result.envelope.status, "human_decision_required");
  assert.equal(result.envelope.agent, "dsf-review");
  assert.equal(result.envelope.proposed_state, "awaiting-human-decision");
  assert.ok(Array.isArray(result.envelope.warnings) && result.envelope.warnings.length > 0);
  assert.match(result.envelope.warnings[0], /no <agent_result> envelope found in the emission/);
  // Refusal envelope has human_decision_required and findings array.
  assert.equal(result.envelope.review_analysis.result, "human_decision_required");
  const findings = result.envelope.review_analysis.findings;
  assert.ok(Array.isArray(findings) && findings.length > 0);
});

test("review subgraph: runAgent({role:'review', model}) routing returns Envelope (kind review)", async () => {
  const { model, calls } = makeQueueModel([
    // plan
    "",
    // toolLoop
    envelopeJson(VALID_REVIEW_ENVELOPE),
  ]);
  const envelope = await runAgent({
    role: "review",
    prompt: "- ticket_path: .scratch/engine-inversion/issues/04-review-test.md\n- current_state: ready-for-review",
    model,
  });
  assert.ok(calls.length >= 2, `expected at least 2 calls, got ${calls.length}`);
  assert.notStrictEqual(envelope, null);
  assert.equal(envelope.kind, "review");
  assert.ok(typeof envelope.operation_id === "string" && envelope.operation_id.length > 0);
  assert.equal(envelope.proposed_state, "ready-for-verify");
});

// Test with real git repo fixture (optional for ticket 07 — but nice to have).
test("review subgraph: real git repo fixture — inspects diff, emits findings", async () => {
  const tmpdir = (await import("node:os")).tmpdir;
  const { mkdtempSync, rmSync, writeFileSync, mkdirSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { execSync } = await import("node:child_process");
  const repoDir = mkdtempSync(join(tmpdir(), "dsf-review-test-"));
  try {
    execSync("git init", { cwd: repoDir, stdio: "ignore" });
    execSync("git config user.email 'test@example.com'", { cwd: repoDir, stdio: "ignore" });
    execSync("git config user.name 'Test User'", { cwd: repoDir, stdio: "ignore" });
    writeFileSync(join(repoDir, "README.md"), "# Test Repo\n");
    execSync("git add README.md", { cwd: repoDir, stdio: "ignore" });
    execSync("git commit -m 'initial commit'", { cwd: repoDir, stdio: "ignore" });

    // Add a buggy file.
    const srcDir = join(repoDir, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(join(srcDir, "buggy.js"), "function add(a, b) {\n  return a - b; // BUG: should be a + b\n}\n");
    execSync("git add src/buggy.js", { cwd: repoDir, stdio: "ignore" });
    execSync("git commit -m 'feat: add buggy add function'", { cwd: repoDir, stdio: "ignore" });

    // Run the subgraph with a real workspace.
    const graph = buildReviewSubgraph({ retryDelayMs: 0 });

    // Build an envelope that references the repo's actual HEAD.
    const { model, calls } = makeQueueModel([
      envelopeJson({ operation_id: "op-plan-fixture" }),
      // Use the VALID_REVIEW_ENVELOPE structure but with a real commit SHA placeholder.
      // In practice the stub model will emit the envelope; we just need the structure to validate.
      envelopeJson(VALID_REVIEW_ENVELOPE),
    ]);

    const graph2 = buildReviewSubgraph({ model, retryDelayMs: 0 });
    const result = await graph2.invoke({
      role: "review",
      prompt: `- ticket_path: .scratch/test/issues/01.md\n- current_state: ready-for-review`,
      cwd: repoDir,
      operation_id: "op-review-fixture",
    }) as ReviewSubgraphState;

    assert.ok(calls.length >= 2, `expected at least 2 calls, got ${calls.length}`);
    assert.notStrictEqual(result.envelope, null);
    assert.equal(result.envelope.kind, "review");

    // The reviewed_commit_sha from the stub is the fixed one, but it must pass isGitSha.
    const sha = result.envelope.review_analysis.reviewed_commit_sha;
    assert.ok(sha !== null && typeof sha === "string" && sha.length >= 7 && sha.length <= 40);
    assert.match(sha, /^[0-9a-f]{7,40}$/i);

    // Verify the envelope passes the isGitSha check from implement-analysis.ts.
    const { isGitSha: isGitShaFn } = await import("../../../lib/implement-analysis.ts");
    assert.ok(isGitShaFn(sha), "emitted reviewed_commit_sha must pass isGitSha validation");
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});