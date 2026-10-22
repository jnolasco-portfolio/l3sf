// Unit tests for the tool loop's context accounting (ticket
// `corridor-2026-10-22/19`). The trace's `in=` count shows the conversation
// growing; these sizes say which part grew it, which is what a compaction
// policy has to be chosen from.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  contextSizesOf,
  formatContextSizes,
  formatTopTools,
  sumContextSizes,
} from "../../../lib/engine/langgraph/context-accounting.ts";

test("context accounting: text only", () => {
  const sizes = contextSizesOf({ text: "hello" });
  assert.deepEqual(sizes, { text: 5, toolArgs: 0, toolResults: 0, perTool: {} });
});

test("context accounting: tool-call arguments are measured as JSON", () => {
  const sizes = contextSizesOf({
    text: "",
    toolCalls: [
      { toolName: "write_file", input: { path: "spec.md", content: "x".repeat(100) } },
      { toolName: "read_file", input: { path: "a.ts" } },
    ],
  });
  assert.equal(sizes.toolArgs, JSON.stringify({ path: "spec.md", content: "x".repeat(100) }).length + JSON.stringify({ path: "a.ts" }).length);
  assert.equal(sizes.toolResults, 0);
});

test("context accounting: object outputs are measured by payload, not [object Object]", () => {
  const output = { ok: true, content: "y".repeat(500) };
  const sizes = contextSizesOf({
    toolResults: [{ toolName: "read_file", output }],
  });
  assert.equal(sizes.toolResults, JSON.stringify(output).length);
  assert.deepEqual(sizes.perTool, { read_file: JSON.stringify(output).length });
});

test("context accounting: per-tool breakdown sums repeated tools", () => {
  const sizes = contextSizesOf({
    toolResults: [
      { toolName: "read_file", output: "a".repeat(10) },
      { toolName: "read_file", output: "b".repeat(20) },
      { toolName: "run_tests", output: "c".repeat(5) },
    ],
  });
  assert.equal(sizes.toolResults, 35);
  assert.deepEqual(sizes.perTool, { read_file: 30, run_tests: 5 });
});

test("context accounting: top three tools, descending", () => {
  assert.equal(
    formatTopTools({ read_file: 100, write_file: 300, run_tests: 200, glob: 1 }),
    "write_file:300,run_tests:200,read_file:100",
  );
  assert.equal(formatTopTools({}), "none");
});

test("context accounting: the trace clause carries every part", () => {
  const clause = formatContextSizes({
    text: 12,
    toolArgs: 34,
    toolResults: 56,
    perTool: { read_file: 56 },
  });
  assert.equal(clause, "ctx=text:12 tool_args:34 tool_results:56 top=read_file:56");
});

test("context accounting: run totals sum the steps and their per-tool maps", () => {
  const totals = sumContextSizes([
    { text: 1, toolArgs: 2, toolResults: 3, perTool: { read_file: 3 } },
    { text: 4, toolArgs: 5, toolResults: 6, perTool: { read_file: 2, run_tests: 4 } },
  ]);
  assert.equal(totals.text, 5);
  assert.equal(totals.toolArgs, 7);
  assert.equal(totals.toolResults, 9);
  assert.deepEqual(totals.perTool, { read_file: 5, run_tests: 4 });
});
