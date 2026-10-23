// Unit tests for tool-result compaction (ticket `corridor-2026-10-22/20`).
// The policy exists because run 6 measured 64,464 of 87,609 added characters
// as tool results; these tests pin the behaviour the loop relies on — the
// newest results stay verbatim, older ones become a marker, and the input
// is never mutated.

import { test } from "node:test";
import assert from "node:assert/strict";

import type { ModelMessage } from "ai";

import {
  DEFAULT_COMPACTION,
  compactToolResults,
  compactionOptionsFromEnv,
  elisionMarker,
} from "../../../lib/engine/langgraph/context-compaction.ts";

function toolMessage(id: string, toolName: string, text: string): ModelMessage {
  return {
    role: "tool",
    content: [
      { type: "tool-result", toolCallId: id, toolName, output: { type: "text", value: text } },
    ],
  };
}

test("compaction: under budget nothing is elided", () => {
  const messages: ModelMessage[] = [
    toolMessage("a", "read_file", "x".repeat(100)),
    toolMessage("b", "read_file", "y".repeat(100)),
  ];
  const result = compactToolResults(messages, { budgetChars: 1_000, keepRecentSteps: 1 });
  assert.equal(result.elidedResults, 0);
  assert.equal(result.elidedChars, 0);
  assert.equal(result.messages.length, 2);
  assert.deepEqual(result.messages, messages);
});

test("compaction: the oldest results are elided first", () => {
  const messages: ModelMessage[] = [
    toolMessage("a", "read_file", "a".repeat(1_000)),
    toolMessage("b", "read_file", "b".repeat(1_000)),
    toolMessage("c", "read_file", "c".repeat(1_000)),
    toolMessage("d", "read_file", "d".repeat(1_000)),
  ];
  const result = compactToolResults(messages, { budgetChars: 2_000, keepRecentSteps: 1 });
  assert.equal(result.elidedResults, 2);
  const first = result.messages[0];
  const second = result.messages[1];
  assert.ok(first && first.role === "tool" && typeof first.content !== "string");
  assert.ok(second && second.role === "tool" && typeof second.content !== "string");
  const firstPart = first.content[0];
  const secondPart = second.content[0];
  assert.ok(firstPart && firstPart.type === "tool-result");
  assert.ok(secondPart && secondPart.type === "tool-result");
  assert.match(String(firstPart.output.type === "text" ? firstPart.output.value : ""), /elided/);
  assert.match(String(secondPart.output.type === "text" ? secondPart.output.value : ""), /elided/);
  // The newest two results stay verbatim.
  const third = result.messages[2];
  assert.ok(third && third.role === "tool" && typeof third.content !== "string");
  const thirdPart = third.content[0];
  assert.ok(thirdPart && thirdPart.type === "tool-result");
  assert.equal(thirdPart.output.type === "text" ? thirdPart.output.value : "", "c".repeat(1_000));
});

test("compaction: the newest results are kept whatever their size", () => {
  const messages: ModelMessage[] = [
    toolMessage("a", "read_file", "a".repeat(50_000)),
    toolMessage("b", "read_file", "b".repeat(50_000)),
  ];
  const result = compactToolResults(messages, { budgetChars: 1_000, keepRecentSteps: 2 });
  assert.equal(result.elidedResults, 0);
});

test("compaction: an elided part keeps its call identity and names the tool", () => {
  const messages: ModelMessage[] = [
    toolMessage("call-1", "read_file", "z".repeat(500)),
    toolMessage("call-2", "run_tests", "ok"),
  ];
  const result = compactToolResults(messages, { budgetChars: 10, keepRecentSteps: 1 });
  const elided = result.messages[0];
  assert.ok(elided && elided.role === "tool" && typeof elided.content !== "string");
  const part = elided.content[0];
  assert.ok(part && part.type === "tool-result");
  assert.equal(part.toolCallId, "call-1");
  assert.equal(part.toolName, "read_file");
  assert.equal(part.output.type, "text");
  assert.equal(
    part.output.type === "text" ? part.output.value : "",
    elisionMarker("read_file", 500),
  );
  assert.equal(result.elidedChars, 500);
});

test("compaction: the input messages are not mutated", () => {
  const messages: ModelMessage[] = [
    toolMessage("a", "read_file", "a".repeat(1_000)),
    toolMessage("b", "read_file", "b".repeat(1_000)),
    toolMessage("c", "read_file", "c".repeat(1_000)),
  ];
  const before = JSON.parse(JSON.stringify(messages)) as ModelMessage[];
  compactToolResults(messages, { budgetChars: 100, keepRecentSteps: 1 });
  assert.deepEqual(messages, before);
});

test("compaction: JSON output is measured by payload", () => {
  const payload = { ok: true, content: "q".repeat(400) };
  const messages: ModelMessage[] = [
    { role: "tool", content: [{ type: "tool-result", toolCallId: "a", toolName: "read_file", output: { type: "json", value: payload } }] },
    toolMessage("b", "read_file", "small"),
  ];
  const result = compactToolResults(messages, { budgetChars: 10, keepRecentSteps: 1 });
  assert.equal(result.elidedChars, JSON.stringify(payload).length);
});

test("compaction: user and assistant messages pass through untouched", () => {
  const messages: ModelMessage[] = [
    { role: "user", content: "do the work" },
    { role: "assistant", content: [{ type: "text", text: "reading" }] },
    toolMessage("a", "read_file", "a".repeat(1_000)),
    toolMessage("b", "read_file", "b"),
  ];
  const result = compactToolResults(messages, { budgetChars: 100, keepRecentSteps: 1 });
  assert.deepEqual(result.messages[0], messages[0]);
  assert.deepEqual(result.messages[1], messages[1]);
});

test("compaction: the budget comes from the environment, and 0 disables it", () => {
  assert.deepEqual(compactionOptionsFromEnv({}), DEFAULT_COMPACTION);
  assert.deepEqual(compactionOptionsFromEnv({ DSF_CONTEXT_BUDGET_CHARS: "5000" }), {
    ...DEFAULT_COMPACTION,
    budgetChars: 5_000,
  });
  assert.equal(compactionOptionsFromEnv({ DSF_CONTEXT_BUDGET_CHARS: "0" }), null);
  assert.deepEqual(compactionOptionsFromEnv({ DSF_CONTEXT_BUDGET_CHARS: "nope" }), DEFAULT_COMPACTION);
  assert.deepEqual(compactionOptionsFromEnv({ DSF_CONTEXT_BUDGET_CHARS: "-5" }), DEFAULT_COMPACTION);
});
