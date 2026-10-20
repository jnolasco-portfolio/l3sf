// Implement subgraph tests (ticket 06). Direct subgraph invocation with stub models
// validates the two-phase skeleton (tool-loop → emit), typed-envelope production via
// Output.object({ schema: DispatchEnvelopeSchema }) — including the schema-enforced
// commit/scope cross-field invariants — rejection of malformed emissions (the tool-phase
// repair/give-up loop was removed), and dispatch routing. The fixture test drives a
// real git repo in a tempdir.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

import { buildImplementSubgraph } from "../../../lib/engine/langgraph/subgraphs/implement.ts";
import { ImplementAnalysisSchema } from "../../../lib/engine/envelope.ts";
import { AiError } from "../../../lib/ai/errors.ts";
import { runAgent } from "../../../lib/engine/dispatch.ts";
import { isGitSha } from "../../../lib/implement-analysis.ts";

type ImplementSubgraphState = {
  role: string;
  prompt: string;
  cwd: string;
  operation_id: string;
  envelope: any; // DispatchEnvelope | null
};

// Valid implement envelope fixture with a real commit SHA.
const VALID_IMPLEMENT_ENVELOPE = {
  operation_id: "op-003",
  ticket_id: ".scratch/engine-inversion/issues/03-implement-test.md",
  agent: "dsf-implement",
  status: "succeeded",
  proposed_state: "ready-for-ci",
  current_state_observed: "ready-to-implement",
  reason: "valid implementation with one commit and passing tests",
  output_artifacts: [
    {
      artifact_id: "commit-abc123def4567890abc123def4567890abc123de",
      type: "commit",
      uri: "refs/heads/implement-test",
      sha: "abc123def4567890abc123def4567890abc123de",
      created_at: "2026-09-18T12:00:00Z",
    },
  ],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2026-09-18T12:00:00Z",
  kind: "implement",
  implement_analysis: {
    commit_sha: "abc123def4567890abc123def4567890abc123de",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    files_changed: ["src/feature.ts"],
    tests_added: ["tests/feature.test.ts"],
    known_limitations: ["limited to core logic"],
    scope_change: false,
    scope_change_reason: null,
  },
};

function envelopeJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...VALID_IMPLEMENT_ENVELOPE, ...overrides });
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

// ---- Git fixture helpers -----------------------------------------------------

function createTempGitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsf-implement-test-"));
  execSync("git init", { cwd: dir, stdio: "ignore" });
  execSync("git config user.email 'test@example.com'", { cwd: dir, stdio: "ignore" });
  execSync("git config user.name 'Test User'", { cwd: dir, stdio: "ignore" });
  writeFileSync(join(dir, "README.md"), "# Test Repo\n");
  execSync("git add README.md", { cwd: dir, stdio: "ignore" });
  execSync("git commit -m 'initial commit'", { cwd: dir, stdio: "ignore" });
  return dir;
}

function cleanupTempDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

// ---- Test suite -------------------------------------------------------------

test("implement subgraph: tool-loop → emit returns a valid implement envelope with commit_sha", async () => {
  const { model, calls } = makeQueueModel([envelopeJson()]);
  const graph = buildImplementSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "implement",
    prompt: "- ticket_path: .scratch/engine-inversion/issues/03-implement-test.md\n- current_state: ready-to-implement",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-implement-1",
  }) as ImplementSubgraphState;

  assert.equal(calls.length, 2, "expected one tool-phase call and one parse-phase call");
  assert.notStrictEqual(result.envelope, null, "envelope must be present");
  assert.equal(result.envelope.kind, "implement");
  assert.equal(result.envelope.operation_id, "op-003");
  assert.equal(result.envelope.proposed_state, "ready-for-ci");
  assert.equal(result.envelope.current_state_observed, "ready-to-implement");
  const parseResult = ImplementAnalysisSchema.safeParse(result.envelope.implement_analysis);
  assert.ok(parseResult.success, `implement_analysis validation failed: ${parseResult.error}`);
  const sha = result.envelope.implement_analysis.commit_sha;
  assert.ok(isGitSha(sha), "emitted commit_sha must pass isGitSha validation");
});

test("implement subgraph: malformed emission is rejected (no silent repair on persistent failure)", async () => {
  // QA r3 F2 regression: the corrective round the role prompt now declares
  // fires once on `NoObjectGeneratedError`. A model that keeps emitting
  // garbage (the queue model reuses its last text on every call) still
  // surfaces the parse failure, so the dispatch refuses as before.
  const badJson = "{ definitely not an envelope }";
  const { model } = makeQueueModel([badJson]);
  const graph = buildImplementSubgraph({ model, retryDelayMs: 0 });

  await assert.rejects(
    graph.invoke({
      role: "implement",
      prompt: "- ticket_path: .scratch/engine-inversion/issues/03-implement-test.md\n- current_state: ready-to-implement",
      cwd: "/tmp/dsf-sandbox",
      operation_id: "op-implement-2",
    }),
    /No object generated/,
    "persistent parse failure must reject the dispatch (corrective round is a single retry)",
  );
});

test("implement subgraph: a parse-phase failure recovers on the corrective round", async () => {
  // QA r3 F2 regression: the T11 first-attempt flakiness the r3 sweep saw
  // — "No object generated" then retry succeeded — comes from a parse-phase
  // parse failure that the previous code surfaced as a fatal
  // `NoObjectGeneratedError`. With the role prompt's corrective section
  // wired in, the same scenario recovers on the corrective round.
  //
  // The prompt is the real role prompt file plus the dispatch context
  // line, so `parseRolePromptSections` finds the corrective section. The
  // queue rotates through three texts: anything (the tool phase sees this; the
  // tool loop has no tools to call, so the loop ends and we move to
  // parse phase), garbage (the parse phase's first call fails to parse), then a valid
  // envelope (the corrective round parses and returns).
  const { readFileSync } = await import("node:fs");
  const rolePrompt = readFileSync(
    new URL(
      "../../../lib/engine/langgraph/prompts/dsf-implement.md",
      import.meta.url,
    ),
    "utf8",
  );
  const promptWithContext =
    rolePrompt +
    "\n\n## Phase-1 user prompt\n\n- ticket_path: .scratch/engine-inversion/issues/03-implement-test.md\n- current_state: ready-to-implement\n";
  const { model, calls } = makeQueueModel([
    "{ the tool phase sees this, has no tool to call, loop ends }",
    "{ definitely not an envelope }",
    envelopeJson(),
  ]);
  const graph = buildImplementSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "implement",
    prompt: promptWithContext,
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-implement-recover",
  }) as ImplementSubgraphState;

  assert.equal(
    calls.length,
    3,
    `expected one tool-phase call, one failed parse-phase call, and one corrective parse-phase call; got calls: ${JSON.stringify(calls)}`,
  );
  assert.notStrictEqual(result.envelope, null, "envelope must be present after the corrective round");
  assert.equal(result.envelope.kind, "implement");
  assert.equal(result.envelope.proposed_state, "ready-for-ci");
});

test("implement subgraph: invalid commit_sha is rejected by the schema (no repair turn)", async () => {
  // Valid JSON whose implement_analysis.commit_sha is not a git SHA: the
  // Output.object schema pass rejects it via gitShaSchema.
  const { model } = makeQueueModel([
    envelopeJson({
      implement_analysis: {
        ...VALID_IMPLEMENT_ENVELOPE.implement_analysis,
        commit_sha: "not-a-sha",
      },
    }),
  ]);
  const graph = buildImplementSubgraph({ model, retryDelayMs: 0 });

  await assert.rejects(
    graph.invoke({
      role: "implement",
      prompt: "- ticket_path: .scratch/engine-inversion/issues/03-implement-test.md\n- current_state: ready-to-implement",
      cwd: "/tmp/dsf-sandbox",
      operation_id: "op-implement-3",
    }),
    /No object generated/,
  );
});

test("implement subgraph: scope_change=false without commit_sha is rejected by the schema", async () => {
  // The ImplementAnalysisSchema.refine cross-field invariant (commit requires
  // a non-null SHA) is enforced by Output.object's schema pass.
  const { model } = makeQueueModel([
    envelopeJson({
      implement_analysis: {
        ...VALID_IMPLEMENT_ENVELOPE.implement_analysis,
        commit_sha: null,
        scope_change: false,
      } as any,
    }),
  ]);
  const graph = buildImplementSubgraph({ model, retryDelayMs: 0 });

  await assert.rejects(
    graph.invoke({
      role: "implement",
      prompt: "- ticket_path: .scratch/engine-inversion/issues/03-implement-test.md\n- current_state: ready-to-implement",
      cwd: "/tmp/dsf-sandbox",
      operation_id: "op-implement-4",
    }),
    /No object generated/,
  );
});

// Ticket `implement-scope-change-evidence-pollution/01` (sweep
// qa-e2e-quick-2026-10-19-rerun, bug 07): the post-parse enrichment in
// `toolLoopNode` used to fabricate `evidence_refs: [{artifact_id:
// "commit-abc1234"}]` whenever the agent's envelope carried no evidence refs
// — including T12 scope-change stops, where no commit exists. The Engine
// wrote the fake reference into the ticket `## Audit`, and later dispatches
// re-adopted it (every corridor T12 carried `commit-abc1234`). The
// enrichment must only fire for a real commit SHA.
test("implement subgraph: scope_change envelope carries no fabricated commit evidence (implement-scope-change-evidence-pollution/01)", async () => {
  const { model } = makeQueueModel([
    "{ tool phase sees this, has no tool to call, loop ends }",
    envelopeJson({
      agent: "dsf-implement",
      status: "human_decision_required",
      proposed_state: "awaiting-human-decision",
      output_artifacts: [],
      implement_analysis: {
        commit_sha: null,
        spec_version: "1.0.0",
        acceptance_criteria_version: "1.0.0",
        files_changed: [],
        tests_added: [],
        known_limitations: [],
        scope_change: true,
        scope_change_reason: "new dep not vetted by dsf-research",
      },
    }),
  ]);
  const graph = buildImplementSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "implement",
    prompt: "- ticket_path: .scratch/engine-inversion/issues/03-implement-test.md\n- current_state: ready-to-implement",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-implement-scope",
  }) as ImplementSubgraphState;

  assert.notStrictEqual(result.envelope, null, "scope_change envelope must be present");
  assert.equal(
    result.envelope.implement_analysis.scope_change,
    true,
    "fixture must carry a scope_change stop",
  );
  assert.deepEqual(
    result.envelope.evidence_refs,
    [],
    "scope_change stop must not gain a fabricated commit evidence ref",
  );
});

test("implement subgraph: enrichment injects the real commit sha into empty evidence_refs", async () => {
  // Companion pin: the enrichment's real purpose (join the implement commit
  // artifact back to the SHA) must keep working for commit-bearing T11
  // envelopes with empty evidence refs.
  const { model } = makeQueueModel([envelopeJson()]);
  const graph = buildImplementSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "implement",
    prompt: "- ticket_path: .scratch/engine-inversion/issues/03-implement-test.md\n- current_state: ready-to-implement",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-implement-enrich",
  }) as ImplementSubgraphState;

  const sha = result.envelope.implement_analysis.commit_sha;
  assert.ok(
    sha && /^[a-f0-9]{7,40}$/i.test(sha),
    "fixture must carry a commit_sha",
  );
  assert.deepEqual(
    result.envelope.evidence_refs,
    [{ artifact_id: `commit-${sha}` }],
    "commit-bearing envelope must gain the real commit evidence ref",
  );
});

// Regression: a transient model failure inside the tool loop is retried with
// backoff rather than surfacing to the caller. `retryDelayMs: 0` keeps the
// backoff sleep at zero so the assertion stays on the call count, not wall
// clock.
test("implement subgraph: transient retry - TIMEOUT inside tool loop retries with backoff (fast path)", async () => {
  const { model, callCount } = makeThrowingModel({
    failCalls: 1,
    thenText: envelopeJson(),
    error: new AiError("TIMEOUT", "upstream timed out"),
  });
  const graph = buildImplementSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "implement",
    prompt: "- ticket_path: .scratch/engine-inversion/issues/03-implement-test.md\n- current_state: ready-to-implement",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-implement-5",
  }) as ImplementSubgraphState;

  assert.notStrictEqual(result.envelope, null);
  assert.ok(callCount() >= 2, "expected at least 2 model calls (retry after TIMEOUT)");
  assert.equal(result.envelope.kind, "implement");
  assert.equal(result.envelope.proposed_state, "ready-for-ci");
});

test("implement subgraph: transient retry - RATE_LIMITED inside tool loop retries with backoff (fast path)", async () => {
  const { model, callCount } = makeThrowingModel({
    failCalls: 1,
    thenText: envelopeJson(),
    error: new AiError("RATE_LIMITED", "rate limit exceeded"),
  });
  const graph = buildImplementSubgraph({ model, retryDelayMs: 0 });
  const result = await graph.invoke({
    role: "implement",
    prompt: "- ticket_path: .scratch/engine-inversion/issues/03-implement-test.md\n- current_state: ready-to-implement",
    cwd: "/tmp/dsf-sandbox",
    operation_id: "op-implement-6",
  }) as ImplementSubgraphState;

  assert.notStrictEqual(result.envelope, null);
  assert.ok(callCount() >= 2, "expected at least 2 model calls (retry after RATE_LIMITED)");
  assert.equal(result.envelope.kind, "implement");
  assert.equal(result.envelope.proposed_state, "ready-for-ci");
});

test("implement subgraph: runAgent({role:'implement', model}) routing returns Envelope (kind implement)", async () => {
  const { model, calls } = makeQueueModel([envelopeJson()]);
  const envelope = await runAgent({
    role: "implement",
    prompt: "- ticket_path: .scratch/engine-inversion/issues/03-implement-test.md\n- current_state: ready-to-implement",
    model,
  });
  assert.equal(calls.length, 2, "expected one tool-phase call and one parse-phase call");
  assert.notStrictEqual(envelope, null);
  assert.equal(envelope.kind, "implement");
  assert.equal(envelope.operation_id, "op-003");
  assert.equal(envelope.proposed_state, "ready-for-ci");
});

// Test with real git repo in tempdir (fixture test from ticket 06 requirements).
test("implement subgraph: real git repo fixture — emits valid commit_sha", async () => {
  const repoDir = createTempGitRepo();
  try {
    const srcDir = join(repoDir, "src");
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(join(srcDir, "feature.ts"), "export function feature() { return 'old'; }\n");
    execSync("git add src/feature.ts", { cwd: repoDir, stdio: "ignore" });
    execSync("git commit -m 'feat: add feature stub'", { cwd: repoDir, stdio: "ignore" });

    const { model, calls } = makeQueueModel([envelopeJson()]);
    const graph = buildImplementSubgraph({ model, retryDelayMs: 0 });
    const result = await graph.invoke({
      role: "implement",
      prompt: `- ticket_path: .scratch/test/issues/01.md\n- current_state: ready-to-implement`,
      cwd: repoDir,
      operation_id: "op-implement-fixture",
    }) as ImplementSubgraphState;

    assert.equal(calls.length, 2, "expected one tool-phase call and one parse-phase call");
    assert.notStrictEqual(result.envelope, null);
    assert.equal(result.envelope.kind, "implement");
    const sha = result.envelope.implement_analysis.commit_sha;
    assert.ok(isGitSha(sha), "emitted commit_sha must pass isGitSha validation");
  } finally {
    cleanupTempDir(repoDir);
  }
});