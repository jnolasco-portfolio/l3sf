// F3 (triage-hallucination fix): `requireToolCall` precondition in the
// shared two-phase typed tool loop (ADR-0026). Production providers must
// produce at least one tool call in the tool phase; cassette/stub providers are
// exempted so hand-authored fixtures keep passing.
//
// Ticket 04 (Refine Sub-agent todo-loop budget pressure): the dispatcher
// must short-circuit the tool phase when the cumulative count of `write_todo`
// calls exceeds the bound and emit a parse-phase directive instructing the
// model to write the spec via `write` directly. The predicate lives at
// `isWriteTodoLoopExhausted` and the directive builder at
// `parsePhasePromptAfterWriteTodoLoop`.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  isWriteTodoLoopExhausted,
  NoToolCallError,
  parsePhasePromptAfterWriteTodoLoop,
  runTypedToolLoop,
  WRITE_TODO_LOOP_LIMIT,
  type TypedToolLoopOptions,
} from "../../../lib/engine/langgraph/typed-tool-loop.ts";
import type { LanguageModel, ToolSet } from "ai";
import { tool } from "ai";
import { z } from "zod";

const SCHEMA = z.object({ hello: z.string() });

function makeTextOnlyModel(
  texts: readonly string[],
  provider: string,
): { model: LanguageModel } {
  let calls = 0;
  const model: LanguageModel = {
    specificationVersion: "v4",
    provider,
    modelId: `${provider}/text-only`,
    supportedUrls: {},
    generateId: () => "stub-id",
    async doGenerate() {
      const text = calls < texts.length ? texts[calls]! : texts[texts.length - 1]!;
      calls += 1;
      return {
        content: [{ type: "text", text }],
        finishReason: { unified: "stop" },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: [],
      };
    },
    async doStream() {
      const text = calls < texts.length ? texts[calls]! : texts[texts.length - 1]!;
      calls += 1;
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "text-start", id: "t1" });
          controller.enqueue({ type: "text-delta", id: "t1", delta: text });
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
        response: { id: "stub", timestamp: new Date(), modelId: `${provider}/text-only` },
      };
    },
  } as unknown as LanguageModel;
  // `calls` stays internal: it is the cursor into `texts`, not a counter any
  // test asserts on.
  return { model };
}

test("typed-tool-loop: requireToolCall throws NoToolCallError on a production provider with no tool calls", async () => {
  // Production-style provider (`openai`) emitting text in the tool phase must
  // refuse the dispatch. The typed-tool-loop catches the upstream cause
  // before the orchestrator's body_quote guard has to fire.
  const { model } = makeTextOnlyModel(['{"hello": "world"}'], "openai");
  const options: TypedToolLoopOptions = {
    model,
    tools: {},
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
    requireToolCall: true,
  };
  await assert.rejects(
    () => runTypedToolLoop(options),
    (err: unknown) => err instanceof NoToolCallError,
    "openai + no tool call + requireToolCall must throw NoToolCallError",
  );
});

test("typed-tool-loop: requireToolCall is bypassed for cassette provider (replay)", async () => {
  // Replay cassettes emit hand-authored envelopes without tool calls.
  // The F3 check must not break the cassette-driven test/replay path.
  const { model } = makeTextOnlyModel(['{"hello": "world"}'], "replay");
  const options: TypedToolLoopOptions = {
    model,
    tools: {},
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
    requireToolCall: true,
  };
  const result = await runTypedToolLoop(options);
  assert.deepEqual(result, { hello: "world" });
});

test("typed-tool-loop: requireToolCall is bypassed for stub-* test providers", async () => {
  const { model } = makeTextOnlyModel(['{"hello": "world"}'], "stub-queue");
  const options: TypedToolLoopOptions = {
    model,
    tools: {},
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
    requireToolCall: true,
  };
  const result = await runTypedToolLoop(options);
  assert.deepEqual(result, { hello: "world" });
});

test("typed-tool-loop: requireToolCall default is false — production model with no tool calls still emits", async () => {
  // When the option is absent, the typed-tool-loop does NOT enforce a
  // tool call; downstream guards (e.g. body_quote) remain the safety
  // net for roles that don't opt in.
  const { model } = makeTextOnlyModel(['{"hello": "world"}'], "openai");
  const options: TypedToolLoopOptions = {
    model,
    tools: {},
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
    // requireToolCall not set — default false
  };
  const result = await runTypedToolLoop(options);
  assert.deepEqual(result, { hello: "world" });
});

test("typed-tool-loop: anthropic provider also enforces requireToolCall", async () => {
  const { model } = makeTextOnlyModel(['{"hello": "world"}'], "anthropic");
  const options: TypedToolLoopOptions = {
    model,
    tools: {},
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
    requireToolCall: true,
  };
  await assert.rejects(
    () => runTypedToolLoop(options),
    (err: unknown) => err instanceof NoToolCallError,
  );
});

test("typed-tool-loop: an unknown future provider is treated as production (requireToolCall enforced)", async () => {
  // Future providers that aren't in the `isTestProvider` allowlist keep
  // the F3 guard. Tests that want to bypass the check must mark their
  // provider explicitly (`replay` or `stub-*`).
  const { model } = makeTextOnlyModel(['{"hello": "world"}'], "openrouter");
  const options: TypedToolLoopOptions = {
    model,
    tools: {},
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
    requireToolCall: true,
  };
  await assert.rejects(
    () => runTypedToolLoop(options),
    (err: unknown) => err instanceof NoToolCallError,
  );
});

test("NoToolCallError: instance name and prototype chain are stable", () => {
  const err = new NoToolCallError("the tool phase produced no tool calls");
  assert.equal(err.name, "NoToolCallError");
  assert.ok(err instanceof Error);
  assert.ok(err instanceof NoToolCallError);
});

// ---- Ticket 04: write_todo loop short-circuit ------------------------------

// Fixture step shape used by `isWriteTodoLoopExhausted`. The dispatcher walks
// `step.content[]` and `step.toolCalls[]` to count `write_todo` invocations;
// the helper mirrors the same walk so the test pins the contract.
function writeTodoStep(toolName: string): { content: unknown[]; toolCalls: unknown[] } {
  return {
    content: toolName === ""
      ? []
      : [{ type: "tool-call", toolName, toolCallId: `tc-${toolName}`, input: "{}" }],
    toolCalls: [{ toolName }],
  };
}

test("isWriteTodoLoopExhausted: returns false when below the limit", () => {
  // A trace with 2 write_todo calls and 1 write call must NOT trip the
  // short-circuit (well under WRITE_TODO_LOOP_LIMIT). The Refine Sub-agent
  // is allowed to take a couple of planning steps before the terminal
  // write to spec.md.
  const steps = [
    writeTodoStep("write_todo"),
    writeTodoStep("write_todo"),
    writeTodoStep("write"),
  ];
  assert.equal(isWriteTodoLoopExhausted(steps), false);
});

test("isWriteTodoLoopExhausted: returns true when cumulative count exceeds the limit", () => {
  // Bug 04 trace: 5 consecutive write_todo calls exhaust the planning
  // budget (WRITE_TODO_LOOP_LIMIT=4, predicate requires count > N). The
  // dispatcher must stop the tool phase here, before the model burns any more
  // planning text on tool-call rounds.
  const steps = Array.from({ length: 5 }, () => writeTodoStep("write_todo"));
  assert.equal(isWriteTodoLoopExhausted(steps), true);
});

test("isWriteTodoLoopExhausted: ignores tool calls other than write_todo", () => {
  // Mixed tool-call traces (read, glob, write) do not count toward the
  // todo-loop bound; only write_todo calls accumulate.
  const steps = [
    writeTodoStep("read"),
    writeTodoStep("glob"),
    writeTodoStep("grep"),
    writeTodoStep("write"),
    writeTodoStep("write_todo"),
    writeTodoStep("write_todo"),
  ];
  assert.equal(isWriteTodoLoopExhausted(steps), false);
});

test("parsePhasePromptAfterWriteTodoLoop: appends the spec-writing directive when the loop fired", () => {
  // When the todo-loop early-exit fires, the dispatcher short-circuits
  // with a directive instructing the model to skip further planning and
  // write the spec directly via the `write` tool (the parse phase carries no
  // tools — the directive is informational and tells the model what the
  // envelope must claim).
  const defaultPrompt = "Return your final typed envelope as a single JSON object.";
  const out = parsePhasePromptAfterWriteTodoLoop({
    exhausted: true,
    defaultPrompt,
  });
  assert.match(out, /write_todo/);
  assert.match(out, /write/);
  assert.match(out, /spec/i);
  // The base finalize instruction must remain present so the schema-bound
  // emission contract is unchanged.
  assert.match(out, /final typed envelope/);
});

test("parsePhasePromptAfterWriteTodoLoop: returns the default prompt when the loop did not fire", () => {
  // The happy path (write_todo used ≤ WRITE_TODO_LOOP_LIMIT times before
  // the terminal write) must NOT trigger the directive — the parse-phase
  // instruction is the standard finalize prompt, unchanged.
  const defaultPrompt = "Return your final typed envelope as a single JSON object.";
  const out = parsePhasePromptAfterWriteTodoLoop({
    exhausted: false,
    defaultPrompt,
  });
  assert.equal(out, defaultPrompt);
});

test("WRITE_TODO_LOOP_LIMIT: default bound is 4 (matches ticket 04)", () => {
  // The ticket pins the bound at 4; the role prompt suggests ≤ 2 in a
  // row to the model, but the dispatcher ceiling is more permissive so
  // brief interleavings of read/glob/write between write_todo calls
  // (the normal refine flow) are not penalized. The two limits together
  // form the budget pressure they were intended to relieve.
  assert.equal(WRITE_TODO_LOOP_LIMIT, 4);
});

// ---- End-to-end: dispatcher short-circuit driven by stub tool-calls --------

// Stub model that emits a `write_todo` tool-call on the first N tool-phase
// calls, then a plain-text envelope on the parse phase (and any tool-phase
// follow-up).
// `textForPhase2` is the literal envelope emitted by the parse phase.
//
// The tool phase is dispatched by `ToolLoopAgent.generate` (no `responseFormat`)
// and the parse phase by `generateText` (with `responseFormat`). The stub
// distinguishes them by inspecting the `responseFormat` field on the
// call options so the assertions can count how many calls each phase
// issued.
function makeWriteTodoLoopStub(
  writeTodoCount: number,
  textForPhase2: string,
): { model: LanguageModel; phase1Calls: () => number; phase2Calls: () => number } {
  let phase1 = 0;
  let phase2 = 0;
  const model = {
    specificationVersion: "v4" as const,
    provider: "stub-write-todo-loop",
    modelId: "stub/write-todo-loop",
    supportedUrls: {} as Record<string, never>,
    generateId: () => "stub-id",
    async doGenerate(options: unknown = {}) {
      const opts = options as { responseFormat?: unknown };
      const isPhase2 = opts.responseFormat != null;
      if (isPhase2) {
        phase2 += 1;
        return {
          content: [{ type: "text" as const, text: textForPhase2 }],
          finishReason: { unified: "stop" as const },
          usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
          warnings: [],
        };
      }
      // Tool phase: emit a write_todo tool-call on the first N calls.
      // Once N is reached, the stub emits plain text so the loop exits
      // naturally and the regression pin for the happy-path case
      // verifies the loop is unaffected below the bound.
      if (phase1 < writeTodoCount) {
        const callIndex = phase1;
        phase1 += 1;
        return {
          content: [
            {
              type: "tool-call" as const,
              toolCallId: `tc-${callIndex}`,
              toolName: "write_todo",
              input: "{}",
            },
          ],
          finishReason: { unified: "tool-calls" as const },
          usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
          warnings: [],
        };
      }
      phase1 += 1;
      return {
        content: [{ type: "text" as const, text: '{"hello":"world"}' }],
        finishReason: { unified: "stop" as const },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: [],
      };
    },
    async doStream() {
      // The ToolLoopAgent / generateText call paths use `doGenerate` in
      // the typed-tool-loop pipeline; `doStream` is a fallback for older
      // surfaces. Return a no-op stream so any unexpected stream call
      // does not crash the test.
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "text-start", id: "t1" });
          controller.enqueue({ type: "text-delta", id: "t1", delta: '{"hello":"world"}' });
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
        response: { id: "stub", timestamp: new Date(), modelId: "stub/write-todo-loop" },
      };
    },
  } as unknown as LanguageModel;
  return {
    model,
    phase1Calls: () => phase1,
    phase2Calls: () => phase2,
  };
}

// A no-op `write_todo` tool: registered with the dispatcher so the
// ToolLoopAgent can execute each tool-call without failing the loop
// with `NoSuchToolError`. The dispatcher does not need the tool's
// output — only its presence to keep the loop advancing.
function noopWriteTodoTool(): ToolSet {
  return {
    write_todo: tool({
      description: "no-op write_todo for typed-tool-loop tests",
      inputSchema: z.object({}).passthrough(),
      execute: async () => ({ ok: true }),
    }),
  };
}

test("typed-tool-loop: write_todo loop short-circuits the tool phase and the envelope still parses", async () => {
  // Regression pin for ticket 04: when 5 write_todo calls land in
  // succession the dispatcher exits the tool phase at WRITE_TODO_LOOP_LIMIT+1
  // (the 5th call), the parse phase runs once to produce the envelope, and the
  // resulting object matches the schema.
  const { model, phase1Calls, phase2Calls } = makeWriteTodoLoopStub(
    20,
    '{"hello":"world"}',
  );
  const options: TypedToolLoopOptions = {
    model,
    tools: noopWriteTodoTool(),
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
  };
  const result = await runTypedToolLoop(options);
  assert.deepEqual(result, { hello: "world" });
  // The loop must have exited before exhausting the queue of 20 write_todo
  // stub calls — WRITE_TODO_LOOP_LIMIT (4) plus the step that triggers it
  // bounds the tool phase to ≤ 5 model calls.
  assert.ok(
    phase1Calls() <= WRITE_TODO_LOOP_LIMIT + 1,
    `expected tool phase calls ≤ ${WRITE_TODO_LOOP_LIMIT + 1}, got ${phase1Calls()}`,
  );
  // The parse phase fires once and the envelope parses.
  assert.equal(phase2Calls(), 1);
});

test("typed-tool-loop: write_todo used within the bound leaves the loop unaffected", async () => {
  // Happy-path pin: writing the spec after ≤ WRITE_TODO_LOOP_LIMIT
  // write_todo calls must not change the loop's behavior. The dispatcher
  // exits the loop on the natural non-tool-calls finish reason, the parse
  // phase emits the envelope, and the result parses against the schema.
  const { model, phase1Calls, phase2Calls } = makeWriteTodoLoopStub(
    2,
    '{"hello":"world"}',
  );
  const options: TypedToolLoopOptions = {
    model,
    tools: noopWriteTodoTool(),
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
  };
  const result = await runTypedToolLoop(options);
  assert.deepEqual(result, { hello: "world" });
  // The tool phase must include the 2 write_todo calls plus the natural
  // "tool-calls → text" termination round the agent runs to confirm
  // the model has stopped calling tools. Below the bound, the loop
  // exits naturally on this confirmation round, NOT on the
  // write_todo-loop early-exit.
  assert.ok(
    phase1Calls() > 2 && phase1Calls() <= WRITE_TODO_LOOP_LIMIT + 2,
    `tool phase should complete naturally (got ${phase1Calls()}, bound=${WRITE_TODO_LOOP_LIMIT})`,
  );
  assert.equal(phase2Calls(), 1);
});