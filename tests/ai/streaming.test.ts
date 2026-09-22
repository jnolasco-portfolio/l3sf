// Ticket 02: `lib/ai/streaming.ts` — the `streamText` facade. Driven with the
// shared v4 stub model so the stream round-trips without a network: the stub's
// `doStream` emits a text-start/delta/end + finish sequence and `streamText`
// aggregates the deltas into `result.text`.
import { test } from "node:test";
import assert from "node:assert/strict";

import { streamModelText } from "../../lib/ai/streaming.ts";
import { makeStubModel } from "../helpers/stub-model.ts";

test("streamModelText: aggregates the streamed deltas into result.text", async () => {
  const model = makeStubModel({ stream: "hello from the stub model" });
  const result = streamModelText({ model, prompt: "tell me hello" });

  // `result.text` is a lazy promise resolving once the stream is consumed.
  assert.equal(typeof result.text, "object");
  const text = await result.text;
  assert.equal(text, "hello from the stub model");
});

test("streamModelText: result exposes the full SDK surface (stream, usage, finishReason)", async () => {
  const model = makeStubModel({ stream: "some tokens" });
  const result = streamModelText({ model, system: "be terse", prompt: "summarize" });

  assert.equal(typeof result.pipeTextStreamToResponse, "function");
  assert.equal(typeof result.textStream[Symbol.asyncIterator], "function");

  const text = await result.text;
  assert.equal(text, "some tokens");
  assert.equal(await result.finishReason, "stop");
});

test("streamModelText: an empty stream yields an empty string", async () => {
  const model = makeStubModel({ stream: "" });
  const result = streamModelText({ model, prompt: "nothing" });

  assert.equal(await result.text, "");
});