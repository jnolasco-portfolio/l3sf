// F3 (triage-hallucination fix): `requireToolCall` precondition in the
// shared two-phase typed tool loop (ADR-0026). Production providers must
// produce at least one tool call in phase 1; cassette/stub providers are
// exempted so hand-authored fixtures keep passing.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  NoToolCallError,
  runTypedToolLoop,
  type TypedToolLoopOptions,
} from "../../../lib/engine/langgraph/typed-tool-loop.ts";
import type { LanguageModel } from "ai";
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
  // Production-style provider (`openai`) emitting text in phase 1 must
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
  const err = new NoToolCallError("phase 1 produced no tool calls");
  assert.equal(err.name, "NoToolCallError");
  assert.ok(err instanceof Error);
  assert.ok(err instanceof NoToolCallError);
});