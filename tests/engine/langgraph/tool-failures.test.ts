// Unit tests for failed-call reporting (ticket `corridor-2026-10-22/21`).
// Run C's verify was refused twice over `run_command` and neither the call
// nor the error was readable anywhere; these tests pin what the trace now
// carries, and that it stays bounded.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ARGS_SUMMARY_LIMIT,
  ERROR_MESSAGE_LIMIT,
  formatToolFailure,
  toolFailuresOf,
  truncate,
} from "../../../lib/engine/langgraph/tool-failures.ts";

test("tool failures: a step with no error parts reports nothing", () => {
  assert.deepEqual(
    toolFailuresOf([
      { type: "text" },
      { type: "tool-call", toolName: "read_file", input: { path: "a.ts" } },
      { type: "tool-result", toolName: "read_file" },
    ]),
    [],
  );
});

test("tool failures: one failed call carries its arguments and error", () => {
  const failures = toolFailuresOf([
    {
      type: "tool-error",
      toolName: "run_command",
      input: { command: "node --version" },
      error: new Error("run_command may only run: node, npm"),
    },
  ]);
  assert.deepEqual(failures, [
    {
      toolName: "run_command",
      argsSummary: JSON.stringify({ command: "node --version" }),
      errorMessage: "run_command may only run: node, npm",
    },
  ]);
});

test("tool failures: every failed call in the step is reported", () => {
  const failures = toolFailuresOf([
    { type: "tool-error", toolName: "read_file", input: { path: "a" }, error: "ENOENT" },
    { type: "tool-result", toolName: "read_file" },
    { type: "tool-error", toolName: "run_tests", input: {}, error: "exit 1" },
  ]);
  assert.deepEqual(
    failures.map((failure) => failure.toolName),
    ["read_file", "run_tests"],
  );
});

test("tool failures: arguments are truncated and say how much was dropped", () => {
  const failures = toolFailuresOf([
    { type: "tool-error", toolName: "write_file", input: { content: "x".repeat(1_000) }, error: "denied" },
  ]);
  const summary = failures[0]?.argsSummary ?? "";
  assert.ok(summary.length > ARGS_SUMMARY_LIMIT);
  assert.match(summary, /…\(\+\d+ chars\)$/);
  assert.ok(summary.startsWith('{"content":"xxx'));
});

test("tool failures: the error message is truncated and says how much was dropped", () => {
  const failures = toolFailuresOf([
    { type: "tool-error", toolName: "run_command", input: {}, error: "e".repeat(1_000) },
  ]);
  const message = failures[0]?.errorMessage ?? "";
  assert.ok(message.length > ERROR_MESSAGE_LIMIT);
  assert.match(message, /…\(\+\d+ chars\)$/);
});

test("tool failures: a non-Error throw is described by its string form", () => {
  assert.equal(
    toolFailuresOf([{ type: "tool-error", toolName: "x", input: {}, error: { code: "EACCES" } }])[0]?.errorMessage,
    JSON.stringify({ code: "EACCES" }),
  );
  assert.equal(
    toolFailuresOf([{ type: "tool-error", toolName: "x", input: {}, error: "boom" }])[0]?.errorMessage,
    "boom",
  );
  assert.equal(
    toolFailuresOf([{ type: "tool-error", toolName: "x", input: {} }])[0]?.errorMessage,
    "(no error reported)",
  );
});

test("tool failures: a missing tool name is named, not blank", () => {
  assert.equal(
    toolFailuresOf([{ type: "tool-error", input: {} }])[0]?.toolName,
    "(unknown tool)",
  );
});

test("tool failures: the trace line carries the call and the error", () => {
  assert.equal(
    formatToolFailure({
      toolName: "run_command",
      argsSummary: '{"command":"node"}',
      errorMessage: "denied",
    }),
    '[typed-tool-loop]   failed run_command args={"command":"node"} error="denied"',
  );
});

test("truncate: short text is untouched", () => {
  assert.equal(truncate("abc", 10), "abc");
  assert.equal(truncate("abcdef", 3), "abc…(+3 chars)");
});
