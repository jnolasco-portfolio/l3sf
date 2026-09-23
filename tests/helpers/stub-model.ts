// Shared test double: a network-free Vercel AI SDK language model stub
// (v4 specification). It implements the two call surfaces the runtime uses
// today — `doGenerate` (the planner's `generateObject`) and `doStream` (the
// `streamText` wrapper) — so tests can drive subgraphs end-to-end without a
// provider. The exact chunk/result shapes are pinned by the probes in the
// ticket-02 analysis and by the tests that consume them.
import type { LanguageModelV4 } from "@ai-sdk/provider";

export interface StubModelOptions {
  // Returns the text a `doGenerate` call should "generate" (parseable JSON
  // for `generateObject`). Default: an empty object.
  generate?: () => string;
  // Static text the `doStream` call streams back. Default: empty string.
  stream?: string;
}

type StubLanguageModelShape = {
  specificationVersion: "v4";
  provider: string;
  modelId: string;
  supportedUrls: Record<string, never>;
  generateId: () => string;
  doGenerate: (input: unknown) => Promise<unknown>;
  doStream: (input: unknown) => Promise<unknown>;
};

// Contracts (verified against `ai` 7.0.111 in the ticket-02 probe):
//   - doGenerate returns `{ content: [{type:"text", text}], finishReason:
//     {unified}, usage: {inputTokens:{total}, outputTokens:{total}},
//     warnings: [] }` — `generateObject` parses `text` against the schema.
//   - doStream returns a ReadableStream of
//     `{type:"text-start"|"text-delta"|"text-end", id, delta}` then a
//     `{type:"finish", finishReason, usage}` chunk — `streamText` aggregates
//     the deltas into `result.text`.
export function makeStubModel(options: StubModelOptions = {}): LanguageModelV4 {
  const usage = { inputTokens: { total: 1 }, outputTokens: { total: 1 } };
  const finishReason = { unified: "stop" as const };
  const text = options.generate ?? (() => "{}");
  const streamText = options.stream ?? "";

  const model: StubLanguageModelShape = {
    specificationVersion: "v4",
    provider: "stub",
    modelId: "stub/test",
    supportedUrls: {},
    generateId: () => "stub-id-1",
    async doGenerate() {
      return {
        content: [{ type: "text", text: text() }],
        finishReason,
        usage,
        warnings: [],
      };
    },
    async doStream() {
      const stream = new ReadableStream<{
        type: string;
        id?: string;
        delta?: string;
        finishReason?: { unified: "stop" };
        usage?: typeof usage;
      }>({
        start(controller) {
          controller.enqueue({ type: "text-start", id: "t1" });
          controller.enqueue({ type: "text-delta", id: "t1", delta: streamText });
          controller.enqueue({ type: "text-end", id: "t1" });
          controller.enqueue({ type: "finish", finishReason, usage });
          controller.close();
        },
      });
      return {
        stream,
        response: { id: "stub-response", timestamp: new Date(), modelId: "stub/test" },
      };
    },
  };
  return model as unknown as LanguageModelV4;
}