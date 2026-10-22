// The tool loop's anti-thrash guards and the wall-clock budget
// (implementation-ground-truth/02).
//
// Every predicate here is a pure function over the tool phase's steps, so
// every test here is a fixture, not a live model. The fixtures are the
// MEASURED failure shapes from the harness A/B (2026-10-21):
//
//   - forty consecutive `write_file` steps (DSF's own harness);
//   - twenty-eight consecutive `shell` steps (opencode carrying DSF's
//     protocol), the last of them `echo hi` repeated verbatim;
//   - a run of tool errors with the role retrying anyway.
//
// A guard that can only be exercised against a live model is a guard that is
// never exercised.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  consecutiveToolErrorRun,
  elapsedStepMs,
  fingerprintOf,
  guardRefusalFor,
  isWallClockBudgetExhausted,
  landedToolCallCount,
  observedToolCallsOf,
  observedToolResultsOf,
  repeatedToolCallRun,
  REPEATED_TOOL_CALL_LIMIT,
  ROLE_TIME_BUDGET_MS,
  timeBudgetMsForRole,
  toolStormRun,
  TOOL_STORM_LIMIT,
  truncateFingerprint,
} from "../../../lib/engine/langgraph/tool-loop-guards.ts";
import {
  NoToolCallError,
  runTypedToolLoop,
  type TypedToolLoopOptions,
} from "../../../lib/engine/langgraph/typed-tool-loop.ts";
import { DispatchError } from "../../../lib/engine/dispatch-error.ts";
import type { LanguageModel, ToolSet } from "ai";
import { tool } from "ai";
import { z } from "zod";

/** A step whose single tool call is `toolName` with `input`. */
function callStep(
  toolName: string,
  input: unknown,
  stepTimeMs = 0,
): Record<string, unknown> {
  return {
    content: [
      { type: "tool-call", toolCallId: `c-${toolName}`, toolName, input },
      {
        type: "tool-result",
        toolCallId: `c-${toolName}`,
        toolName,
        output: { type: "text", value: "ok" },
      },
    ],
    performance: { stepTimeMs },
  };
}

/**
 * A step whose single tool call failed.
 *
 * The shape is the SDK's OWN shape for a client-executed tool that throws:
 * a content part of type `tool-error` carrying the error. It is NOT a
 * `tool-result` whose output says `error-text` — that is the
 * provider-executed shape and the ModelMessage shape, and a detector that
 * reads only that one sees no failures at all against DSF's tools.
 */
function errorStep(
  toolName: string,
  input: unknown,
  stepTimeMs = 0,
): Record<string, unknown> {
  return {
    content: [
      { type: "tool-call", toolCallId: `c-${toolName}`, toolName, input },
      {
        type: "tool-error",
        toolCallId: `c-${toolName}`,
        toolName,
        input,
        error: new Error("boom"),
        dynamic: false,
      },
    ],
    performance: { stepTimeMs },
  };
}

/** A step whose tool execution was denied. */
function deniedStep(
  toolName: string,
  stepTimeMs = 0,
): Record<string, unknown> {
  return {
    content: [
      {
        type: "tool-output-denied",
        toolCallId: `c-${toolName}`,
        toolName,
        dynamic: false,
      },
    ],
    performance: { stepTimeMs },
  };
}

/** A step with no tool call — the loop's terminating step. */
function emptyStep(stepTimeMs = 0): Record<string, unknown> {
  return { content: [{ type: "text", text: "done" }], performance: { stepTimeMs } };
}

test("tool-loop-guards: observedToolCallsOf reads the tool name and the arguments", () => {
  const calls = observedToolCallsOf(callStep("write_file", { path: "a.ts" }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.toolName, "write_file");
  assert.deepEqual(calls[0]!.input, { path: "a.ts" });
});

test("tool-loop-guards: observedToolCallsOf falls back to the toolCalls array", () => {
  const calls = observedToolCallsOf({
    content: [{ type: "text", text: "no part here" }],
    toolCalls: [{ toolName: "read_file", input: { path: "b.ts" } }],
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.toolName, "read_file");
});

test("tool-loop-guards: observedToolResultsOf marks a tool-error as a failure", () => {
  const ok = observedToolResultsOf(callStep("write_file", {}));
  assert.equal(ok.length, 1);
  assert.equal(ok[0]!.isError, false);

  // The SDK's own shape for a client tool that throws.
  const bad = observedToolResultsOf(errorStep("write_file", {}));
  assert.equal(bad.length, 1);
  assert.equal(bad[0]!.isError, true);
});

test("tool-loop-guards: observedToolResultsOf marks a denied execution as a failure", () => {
  const denied = observedToolResultsOf(deniedStep("run_command"));
  assert.equal(denied.length, 1);
  assert.equal(denied[0]!.isError, true);
});

test("tool-loop-guards: observedToolResultsOf still reads the provider-executed error shape", () => {
  // A provider-executed tool reports its failure in the output's type. DSF's
  // tools are all client-executed, so this branch is the exception — but it
  // is the shape the SDK uses for a provider-executed tool, so it is read.
  const providerExecuted = {
    content: [
      { type: "tool-call", toolCallId: "c-1", toolName: "provider_tool", input: {} },
      {
        type: "tool-result",
        toolCallId: "c-1",
        toolName: "provider_tool",
        output: { type: "error-text", value: "boom" },
      },
    ],
  };
  const results = observedToolResultsOf(providerExecuted);
  assert.equal(results.length, 1);
  assert.equal(results[0]!.isError, true);
});

test("tool-loop-guards: fingerprintOf is stable across key order", () => {
  assert.equal(
    fingerprintOf({ path: "a.ts", content: "x" }),
    fingerprintOf({ content: "x", path: "a.ts" }),
  );
  assert.notEqual(fingerprintOf({ path: "a.ts" }), fingerprintOf({ path: "b.ts" }));
});

test("tool-loop-guards: repeatedToolCallRun catches the verbatim repeat storm", () => {
  // The measured shape: the same call, the same arguments, over and over.
  const steps = [
    callStep("shell", { command: "echo hi" }),
    callStep("shell", { command: "echo hi" }),
    callStep("shell", { command: "echo hi" }),
  ];
  const run = repeatedToolCallRun(steps, 3);
  assert.notEqual(run, null);
  assert.equal(run!.toolName, "shell");
  assert.equal(run!.count, 3);
  assert.match(run!.fingerprint, /echo hi/);
});

test("tool-loop-guards: repeatedToolCallRun ignores a repeat broken by another call", () => {
  const steps = [
    callStep("shell", { command: "echo hi" }),
    callStep("shell", { command: "echo hi" }),
    callStep("read_file", { path: "a.ts" }),
    callStep("shell", { command: "echo hi" }),
  ];
  assert.equal(repeatedToolCallRun(steps, 3), null);
});

test("tool-loop-guards: repeatedToolCallRun ignores a repeat with different arguments", () => {
  const steps = [
    callStep("write_file", { path: "a.ts", content: "1" }),
    callStep("write_file", { path: "a.ts", content: "2" }),
    callStep("write_file", { path: "a.ts", content: "3" }),
  ];
  assert.equal(repeatedToolCallRun(steps, 3), null);
});

test("tool-loop-guards: repeatedToolCallRun resets on the terminating step", () => {
  const steps = [
    callStep("shell", { command: "echo hi" }),
    callStep("shell", { command: "echo hi" }),
    emptyStep(),
    callStep("shell", { command: "echo hi" }),
  ];
  assert.equal(repeatedToolCallRun(steps, 3), null);
});

test("tool-loop-guards: toolStormRun catches the write_file storm", () => {
  // The measured shape: forty consecutive `write_file` steps with slightly
  // different content, so the exact-call detector misses it.
  const steps = Array.from({ length: 8 }, (_, i) =>
    callStep("write_file", { path: "script.ts", content: `attempt ${i}` }),
  );
  const storm = toolStormRun(steps, 8);
  assert.notEqual(storm, null);
  assert.equal(storm!.toolName, "write_file");
  assert.equal(storm!.count, 8);
});

test("tool-loop-guards: toolStormRun tolerates a short run of one tool", () => {
  const steps = Array.from({ length: 7 }, () => callStep("read_file", { path: "a.ts" }));
  assert.equal(toolStormRun(steps, 8), null);
});

test("tool-loop-guards: toolStormRun resets when a different tool appears", () => {
  const steps = [
    ...Array.from({ length: 7 }, () => callStep("write_file", { path: "a.ts" })),
    callStep("read_file", { path: "b.ts" }),
    callStep("write_file", { path: "a.ts" }),
  ];
  assert.equal(toolStormRun(steps, 8), null);
});

test("tool-loop-guards: toolStormRun does not count a step that calls two tools", () => {
  const steps = Array.from({ length: 10 }, () => ({
    content: [
      { type: "tool-call", toolCallId: "c1", toolName: "write_file", input: { path: "a.ts" } },
      { type: "tool-call", toolCallId: "c2", toolName: "read_file", input: { path: "b.ts" } },
    ],
  }));
  assert.equal(toolStormRun(steps, 8), null);
});

test("tool-loop-guards: consecutiveToolErrorRun catches the retry loop", () => {
  const steps = [
    errorStep("write_file", { path: "a.ts" }),
    errorStep("write_file", { path: "a.ts" }),
    errorStep("write_file", { path: "a.ts" }),
  ];
  const run = consecutiveToolErrorRun(steps, 3);
  assert.notEqual(run, null);
  assert.equal(run!.toolName, "write_file");
  assert.equal(run!.count, 3);
});

test("tool-loop-guards: consecutiveToolErrorRun resets after a successful call", () => {
  const steps = [
    errorStep("write_file", { path: "a.ts" }),
    errorStep("write_file", { path: "a.ts" }),
    callStep("write_file", { path: "a.ts" }),
    errorStep("write_file", { path: "a.ts" }),
  ];
  assert.equal(consecutiveToolErrorRun(steps, 3), null);
});

test("tool-loop-guards: elapsedStepMs sums the step times", () => {
  const steps = [callStep("a", {}, 1_000), callStep("b", {}, 2_500), emptyStep(500)];
  assert.equal(elapsedStepMs(steps), 4_000);
});

test("tool-loop-guards: elapsedStepMs tolerates a step with no performance block", () => {
  assert.equal(elapsedStepMs([{ content: [] }]), 0);
});

test("tool-loop-guards: isWallClockBudgetExhausted trips at the budget", () => {
  const steps = [callStep("a", {}, 300_000), callStep("b", {}, 200_000)];
  assert.equal(elapsedStepMs(steps), 500_000);
  assert.equal(isWallClockBudgetExhausted(steps, 600_000), false);
  assert.equal(isWallClockBudgetExhausted(steps, 500_001), false);
  assert.equal(isWallClockBudgetExhausted(steps, 500_000), true);
  assert.equal(isWallClockBudgetExhausted(steps, 499_999), true);
});

test("tool-loop-guards: isWallClockBudgetExhausted is disabled by a zero budget", () => {
  assert.equal(isWallClockBudgetExhausted([callStep("a", {}, 10_000_000)], 0), false);
});

test("tool-loop-guards: the implement budget sits between a legitimate run and a thrashing one", () => {
  // The measured legitimate implement runs were 283-314 s (24 steps, FR-3)
  // and 613 s (40 steps, FR-1 — seven acceptance criteria, and the role was
  // debugging a real bug in its own implementation). A thrashing one was
  // 991-1,315 s.
  //
  // The budget is sized against a legitimate run of a FULL ticket, not one
  // measurement of one ticket. A 600 s budget stopped the FR-1 run at
  // 613 s while it was making progress.
  const budget = ROLE_TIME_BUDGET_MS["implement"]!;
  assert.ok(
    budget > 613_000,
    `budget ${budget} must exceed a legitimate 40-step run`,
  );
  // The budget is NOT the thrash bound. The measured thrash range is
  // 991-1,315 s and the budget is above it, on purpose: the anti-thrash
  // detectors stop a thrash at step 3 to step 8 with a diagnosis, and the
  // budget's whole job is to be too generous to fire on legitimate work.
  // The budget is NOT the thrash bound, and there is deliberately no
  // assertion that it is. The anti-thrash detectors stop a thrash at step 3
  // to step 8 with a diagnosis; the budget's whole job is to be too
  // generous to fire on legitimate work.
});

test("tool-loop-guards: every budget is twice the longest legitimate observation", () => {
  // The sizing rule, stated as a test so the table and the rule cannot
  // drift apart. The observations are the corridor run of 2026-10-22, the
  // first that measured legitimate runs of a FULL ticket.
  const longestLegitimate: Readonly<Record<string, number>> = {
    implement: 613_000,
    refine: 489_000,
    research: 489_000,
    review: 357_000,
    verify: 676_000,
    triage: 49_000,
    ci: 2_000,
  };
  for (const [role, observed] of Object.entries(longestLegitimate)) {
    const budget = ROLE_TIME_BUDGET_MS[role]!;
    assert.ok(
      budget >= observed * 2,
      `the ${role} budget ${budget} must be at least twice its longest legitimate observation ${observed}`,
    );
  }
});

test("tool-loop-guards: timeBudgetMsForRole reads the table", () => {
  assert.equal(timeBudgetMsForRole("implement", {}), ROLE_TIME_BUDGET_MS["implement"]);
  assert.equal(timeBudgetMsForRole("nonexistent-role", {}), null);
  assert.equal(timeBudgetMsForRole(undefined, {}), null);
});

test("tool-loop-guards: timeBudgetMsForRole honours the env override", () => {
  const env = { DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT: "1234" };
  assert.equal(timeBudgetMsForRole("implement", env), 1234);
});

test("tool-loop-guards: timeBudgetMsForRole ignores a malformed env override", () => {
  const env = { DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT: "not-a-number" };
  assert.equal(timeBudgetMsForRole("implement", env), ROLE_TIME_BUDGET_MS["implement"]);
});

// ---- End-to-end: the guard refuses the dispatch -----------------------------

const SCHEMA = z.object({ hello: z.string() });

/**
 * A stub model that emits the same tool call, with the same arguments, on
 * every tool-phase round.
 *
 * The `responseFormat` check distinguishes the tool phase from the parse
 * phase: the tool phase runs without it, the parse phase with it. If the
 * guard works, the parse phase never runs — the refusal happens first.
 */
function makeRepeatingToolStub(
  toolName: string,
  input: unknown,
): { model: LanguageModel; phase1Calls: () => number; phase2Calls: () => number } {
  let phase1 = 0;
  let phase2 = 0;
  const model = {
    specificationVersion: "v4" as const,
    provider: "stub-repeating-tool",
    modelId: "stub/repeating-tool",
    supportedUrls: {} as Record<string, never>,
    generateId: () => "stub-id",
    async doGenerate(options: unknown = {}) {
      const opts = options as { responseFormat?: unknown };
      if (opts.responseFormat != null) {
        phase2 += 1;
        return {
          content: [{ type: "text" as const, text: '{"hello":"world"}' }],
          finishReason: { unified: "stop" as const },
          usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
          warnings: [],
        };
      }
      const callIndex = phase1;
      phase1 += 1;
      return {
        content: [
          {
            type: "tool-call" as const,
            toolCallId: `tc-${callIndex}`,
            toolName,
            // The SDK parses a tool call's input from its JSON STRING.
            // Handing it an object makes the SDK throw before the tool
            // ever runs.
            input: JSON.stringify(input),
          },
        ],
        finishReason: { unified: "tool-calls" as const },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: [],
      };
    },
    async doStream() {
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
        response: { id: "stub", timestamp: new Date(), modelId: "stub/repeating-tool" },
      };
    },
  } as unknown as LanguageModel;
  return { model, phase1Calls: () => phase1, phase2Calls: () => phase2 };
}

function noopTool(toolName: string): ToolSet {
  return {
    [toolName]: tool({
      description: `no-op ${toolName} for guard tests`,
      inputSchema: z.object({}).passthrough(),
      execute: async () => ({ ok: true }),
    }),
  };
}

test("tool-loop-guards: the repeated-call guard refuses the dispatch before the parse phase", async () => {
  const { model, phase1Calls, phase2Calls } = makeRepeatingToolStub("shell", {
    command: "echo hi",
  });
  const options: TypedToolLoopOptions = {
    model,
    tools: noopTool("shell"),
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
    role: "implement",
  };
  await assert.rejects(
    () => runTypedToolLoop(options),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError, `expected a DispatchError, got ${String(err)}`);
      assert.equal(err.code, "TOOL_LOOP_BUDGET_EXHAUSTED");
      assert.equal(err.role, "implement");
      const cause = err.cause as { trigger?: string; tool?: string; count?: number };
      assert.equal(cause.trigger, "repeated_tool_call");
      assert.equal(cause.tool, "shell");
      assert.equal(cause.count, REPEATED_TOOL_CALL_LIMIT);
      return true;
    },
  );
  // The refusal must be FAST: the loop stops at the threshold, and the parse
  // phase never runs (a parse phase would let the role produce an envelope
  // on top of the time it already wasted).
  assert.ok(
    phase1Calls() <= REPEATED_TOOL_CALL_LIMIT,
    `expected ≤ ${REPEATED_TOOL_CALL_LIMIT} tool-phase calls, got ${phase1Calls()}`,
  );
  assert.equal(phase2Calls(), 0);
});

test("tool-loop-guards: the storm guard refuses a run of one tool with varying arguments", async () => {
  // The measured DSF shape: forty `write_file` steps whose content differs,
  // so the exact-call detector misses them and the storm detector does not.
  let phase1 = 0;
  const model = {
    specificationVersion: "v4" as const,
    provider: "stub-tool-storm",
    modelId: "stub/tool-storm",
    supportedUrls: {} as Record<string, never>,
    generateId: () => "stub-id",
    async doGenerate(options: unknown = {}) {
      const opts = options as { responseFormat?: unknown };
      if (opts.responseFormat != null) {
        return {
          content: [{ type: "text" as const, text: '{"hello":"world"}' }],
          finishReason: { unified: "stop" as const },
          usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
          warnings: [],
        };
      }
      const callIndex = phase1;
      phase1 += 1;
      return {
        content: [
          {
            type: "tool-call" as const,
            toolCallId: `tc-${callIndex}`,
            toolName: "write_file",
            input: JSON.stringify({
              path: "script.ts",
              content: `attempt ${callIndex}`,
            }),
          },
        ],
        finishReason: { unified: "tool-calls" as const },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: [],
      };
    },
    async doStream() {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "text-start", id: "t1" });
          controller.enqueue({ type: "text-delta", id: "t1", delta: "{}" });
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
        response: { id: "stub", timestamp: new Date(), modelId: "stub/tool-storm" },
      };
    },
  } as unknown as LanguageModel;

  const options: TypedToolLoopOptions = {
    model,
    tools: noopTool("write_file"),
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
    role: "implement",
  };
  await assert.rejects(
    () => runTypedToolLoop(options),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError, `expected a DispatchError, got ${String(err)}`);
      assert.equal(err.code, "TOOL_LOOP_BUDGET_EXHAUSTED");
      const cause = err.cause as { trigger?: string; tool?: string; count?: number };
      assert.equal(cause.trigger, "tool_storm");
      assert.equal(cause.tool, "write_file");
      assert.equal(cause.count, TOOL_STORM_LIMIT);
      return true;
    },
  );
  assert.ok(
    phase1 <= TOOL_STORM_LIMIT,
    `expected ≤ ${TOOL_STORM_LIMIT} tool-phase calls, got ${phase1}`,
  );
});

// ---- D3: the tool-call precondition ---------------------------------------

test("tool-loop-guards: D3 refuses a tool phase that produced no tool call", async () => {
  // The measured one-line-plan failure: the role emitted a plan and stopped
  // without calling a single tool. The refusal must be TYPED, so the verb
  // surfaces it as itself rather than as the generic DISPATCH_FAILED.
  let phase2 = 0;
  const model = {
    specificationVersion: "v4" as const,
    provider: "openai",
    modelId: "openai/text-only",
    supportedUrls: {} as Record<string, never>,
    generateId: () => "stub-id",
    async doGenerate(options: unknown = {}) {
      const opts = options as { responseFormat?: unknown };
      if (opts.responseFormat != null) {
        phase2 += 1;
        return {
          content: [{ type: "text" as const, text: '{"hello":"world"}' }],
          finishReason: { unified: "stop" as const },
          usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
          warnings: [],
        };
      }
      return {
        content: [{ type: "text" as const, text: "I will read the ticket first." }],
        finishReason: { unified: "stop" as const },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: [],
      };
    },
    async doStream() {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "text-start", id: "t1" });
          controller.enqueue({ type: "text-delta", id: "t1", delta: "{}" });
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
        response: { id: "stub", timestamp: new Date(), modelId: "openai/text-only" },
      };
    },
  } as unknown as LanguageModel;

  const options: TypedToolLoopOptions = {
    model,
    tools: {},
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
    role: "triage",
    requireToolCall: true,
  };
  await assert.rejects(
    () => runTypedToolLoop(options),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError, `expected a DispatchError, got ${String(err)}`);
      assert.equal(err.code, "TOOL_PHASE_NO_TOOL_CALL");
      assert.equal(err.role, "triage");
      const cause = err.cause as { trigger?: string };
      assert.equal(cause.trigger, "no_tool_call");
      return true;
    },
  );
  // The parse phase must not run: the role produced no tool call, so there
  // is nothing to parse into an envelope.
  assert.equal(phase2, 0);
});

test("tool-loop-guards: toolStormRun counts calls, not steps", () => {
  // A model can emit several tool calls in one response. Eight `write_file`
  // calls in one step is as stuck as eight steps of `write_file`.
  const oneStep = {
    content: Array.from({ length: 8 }, (_, i) => ({
      type: "tool-call",
      toolCallId: `c-${i}`,
      toolName: "write_file",
      input: { path: `file-${i}.ts` },
    })),
  };
  const storm = toolStormRun([oneStep], 8);
  assert.notEqual(storm, null);
  assert.equal(storm!.toolName, "write_file");
  assert.equal(storm!.count, 8);
});

test("tool-loop-guards: toolStormRun leaves write_todo to its own budget", () => {
  // `write_todo` has WRITE_TODO_LOOP_LIMIT and a recoverable path. A hard
  // refusal here would preempt the directive that lets the role write the
  // spec directly.
  const steps = Array.from({ length: 20 }, () => callStep("write_todo", {}));
  assert.equal(toolStormRun(steps, 8), null);
  assert.equal(repeatedToolCallRun(steps, 3), null);
});

// ---- The refusal builder, branch by branch ---------------------------------

test("tool-loop-guards: guardRefusalFor returns the repeated-call refusal", () => {
  const steps = [
    callStep("shell", { command: "echo hi" }),
    callStep("shell", { command: "echo hi" }),
    callStep("shell", { command: "echo hi" }),
  ];
  const refusal = guardRefusalFor(steps, "implement", 0);
  assert.notEqual(refusal, null);
  assert.equal(refusal!.trigger, "repeated_tool_call");
  assert.equal(refusal!.telemetry["tool"], "shell");
  assert.equal(refusal!.telemetry["count"], 3);
  assert.equal(refusal!.telemetry["commit_calls"], 0);
  assert.match(refusal!.message, /3 times in a row/);
});

test("tool-loop-guards: guardRefusalFor returns the storm refusal", () => {
  const steps = Array.from({ length: 8 }, (_, i) =>
    callStep("write_file", { path: "script.ts", content: `attempt ${i}` }),
  );
  const refusal = guardRefusalFor(steps, "implement", 0);
  assert.notEqual(refusal, null);
  assert.equal(refusal!.trigger, "tool_storm");
  assert.equal(refusal!.telemetry["tool"], "write_file");
  assert.equal(refusal!.telemetry["count"], 8);
});

test("tool-loop-guards: guardRefusalFor returns the consecutive-error refusal", () => {
  const steps = [
    errorStep("write_file", { path: "a.ts" }),
    errorStep("write_file", { path: "b.ts" }),
    errorStep("write_file", { path: "c.ts" }),
  ];
  const refusal = guardRefusalFor(steps, "implement", 0);
  assert.notEqual(refusal, null);
  assert.equal(refusal!.trigger, "consecutive_tool_errors");
  assert.equal(refusal!.telemetry["tool"], "write_file");
  assert.equal(refusal!.telemetry["count"], 3);
});

test("tool-loop-guards: guardRefusalFor counts consecutive error STEPS, not one tool", () => {
  // A role alternating two failing tools is as stuck as one hammering a
  // single tool, and keying the run on the tool name would let it through.
  const steps = [
    errorStep("write_file", { path: "a.ts" }),
    errorStep("run_command", { argv: ["npm", "test"] }),
    errorStep("write_file", { path: "b.ts" }),
  ];
  const refusal = guardRefusalFor(steps, "implement", 0);
  assert.notEqual(refusal, null);
  assert.equal(refusal!.trigger, "consecutive_tool_errors");
  assert.equal(refusal!.telemetry["count"], 3);
});

test("tool-loop-guards: guardRefusalFor returns the wall-clock refusal", () => {
  // A step long enough to exceed the implement budget, derived from the
  // budget so this test does not rot when the budget is re-sized.
  const overBudget = ROLE_TIME_BUDGET_MS["implement"]! + 100_000;
  const steps = [callStep("write_file", { path: "a.ts" }, overBudget)];
  const refusal = guardRefusalFor(steps, "implement", 0);
  assert.notEqual(refusal, null);
  assert.equal(refusal!.trigger, "wall_clock");
  assert.equal(refusal!.telemetry["elapsed_ms"], overBudget);
  assert.equal(refusal!.telemetry["budget_ms"], ROLE_TIME_BUDGET_MS["implement"]);
  assert.equal(refusal!.telemetry["steps"], 1);
  assert.match(refusal!.message, /wall-clock budget/);
});

test("tool-loop-guards: the wall-clock refusal reports the operator's override, not the default", () => {
  const previous = process.env["DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT"];
  process.env["DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT"] = "1234";
  try {
    const steps = [callStep("write_file", { path: "a.ts" }, 2_000)];
    const refusal = guardRefusalFor(steps, "implement", 0);
    assert.notEqual(refusal, null);
    assert.equal(refusal!.trigger, "wall_clock");
    assert.equal(refusal!.telemetry["budget_ms"], 1234);
  } finally {
    if (previous === undefined) delete process.env["DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT"];
    else process.env["DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT"] = previous;
  }
});

test("tool-loop-guards: a zero budget disables the wall-clock guard", () => {
  const previous = process.env["DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT"];
  process.env["DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT"] = "0";
  try {
    const steps = [callStep("write_file", { path: "a.ts" }, 999_999)];
    assert.equal(guardRefusalFor(steps, "implement", 0), null);
  } finally {
    if (previous === undefined) delete process.env["DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT"];
    else process.env["DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT"] = previous;
  }
});

test("tool-loop-guards: a dispatch that landed its commit is exempt", () => {
  const steps = [
    callStep("shell", { command: "echo hi" }),
    callStep("shell", { command: "echo hi" }),
    callStep("shell", { command: "echo hi" }),
  ];
  assert.notEqual(guardRefusalFor(steps, "implement", 0), null);
  // The work is done. A guard must not discard it.
  assert.equal(guardRefusalFor(steps, "implement", 1), null);
});

test("tool-loop-guards: a role with no budget has no wall-clock refusal", () => {
  // The budget table is keyed by role. A role the table does not name —
  // including a run whose role was never passed — is unbudgeted, and the
  // anti-thrash detectors are what guard it.
  const steps = [callStep("shell", { command: "echo hi" }, 999_999)];
  assert.equal(guardRefusalFor(steps, undefined, 0), null);
  assert.equal(guardRefusalFor(steps, "a-role-with-no-budget", 0), null);
});

// ---- Landed commits, not attempted ones ------------------------------------

test("tool-loop-guards: landedToolCallCount counts only calls that succeeded", () => {
  const landed = {
    content: [
      { type: "tool-call", toolCallId: "c-1", toolName: "create_commit", input: {} },
      { type: "tool-result", toolCallId: "c-1", toolName: "create_commit", output: { type: "text", value: '{"sha":"abc1234"}' } },
    ],
  };
  assert.equal(landedToolCallCount([landed], "create_commit"), 1);

  const failed = {
    content: [
      { type: "tool-call", toolCallId: "c-1", toolName: "create_commit", input: {} },
      { type: "tool-error", toolCallId: "c-1", toolName: "create_commit", input: {}, error: new Error("denied") },
    ],
  };
  // A refused commit did not land, and it must not exempt the guards.
  assert.equal(landedToolCallCount([failed], "create_commit"), 0);
});

test("tool-loop-guards: a FAILED create_commit does not exempt the guards", () => {
  const steps = [
    {
      content: [
        { type: "tool-call", toolCallId: "c-1", toolName: "create_commit", input: { message: "x" } },
        { type: "tool-error", toolCallId: "c-1", toolName: "create_commit", input: { message: "x" }, error: new Error("denied") },
      ],
    },
    {
      content: [
        { type: "tool-call", toolCallId: "c-2", toolName: "create_commit", input: { message: "x" } },
        { type: "tool-error", toolCallId: "c-2", toolName: "create_commit", input: { message: "x" }, error: new Error("denied") },
      ],
    },
    {
      content: [
        { type: "tool-call", toolCallId: "c-3", toolName: "create_commit", input: { message: "x" } },
        { type: "tool-error", toolCallId: "c-3", toolName: "create_commit", input: { message: "x" }, error: new Error("denied") },
      ],
    },
  ];
  const refusal = guardRefusalFor(steps, "implement", landedToolCallCount(steps, "create_commit"));
  assert.notEqual(refusal, null);
  // The error guard is checked first: a refused commit is a failing tool,
  // and "the tool failed three times" is the actionable diagnosis.
  assert.equal(refusal!.trigger, "consecutive_tool_errors");
  assert.equal(refusal!.telemetry["commit_calls"], 0);
});

// ---- The measured stuck shapes ---------------------------------------------

test("tool-loop-guards: the measured forty-step write_file storm is a tool_storm", () => {
  // The shape DSF's own harness produced: forty consecutive `write_file`
  // steps, rewriting a script the role could not run.
  const steps = Array.from({ length: 40 }, (_, i) =>
    callStep("write_file", { path: "script.ts", content: `attempt ${i}` }),
  );
  const storm = toolStormRun(steps, TOOL_STORM_LIMIT);
  assert.notEqual(storm, null);
  assert.equal(storm!.toolName, "write_file");
  assert.equal(storm!.count, TOOL_STORM_LIMIT);
  assert.equal(guardRefusalFor(steps, "implement", 0)!.trigger, "tool_storm");
});

test("tool-loop-guards: the measured twenty-eight-step shell storm is caught", () => {
  // The shape opencode carrying DSF's protocol produced: twenty-eight
  // consecutive shell calls, the last of them `echo hi` repeated verbatim.
  // Under DSF's tool surface that is `run_command`.
  //
  // The identical calls are caught by the repeated-call detector, which is
  // checked first; the same run with varying arguments is caught by the
  // storm detector. Both are the same pathology.
  const identical = Array.from({ length: 28 }, () =>
    callStep("run_command", { argv: ["echo", "hi"] }),
  );
  assert.equal(guardRefusalFor(identical, "implement", 0)!.trigger, "repeated_tool_call");

  const varying = Array.from({ length: 28 }, (_, i) =>
    callStep("run_command", { argv: ["echo", String(i)] }),
  );
  assert.equal(guardRefusalFor(varying, "implement", 0)!.trigger, "tool_storm");
});

test("tool-loop-guards: the measured verbatim echo-hi repeat is a repeated_tool_call", () => {
  const steps = Array.from({ length: 36 }, () =>
    callStep("run_command", { argv: ["echo", "hi"] }),
  );
  const refusal = guardRefusalFor(steps, "implement", 0);
  assert.notEqual(refusal, null);
  assert.equal(refusal!.trigger, "repeated_tool_call");
  assert.equal(refusal!.telemetry["count"], REPEATED_TOOL_CALL_LIMIT);
});

// ---- The false-positive guards ---------------------------------------------

test("tool-loop-guards: a repo scan of eight reads is not a storm", () => {
  // Research step 2 is "use read_file, search_files, search_content to map
  // the repo surface". Eight reads in a row is a scan, not a thrash.
  const steps = Array.from({ length: 8 }, (_, i) =>
    callStep("read_file", { path: `src/file-${i}.ts` }),
  );
  assert.equal(toolStormRun(steps, TOOL_STORM_LIMIT), null);
  assert.equal(guardRefusalFor(steps, "research", 0), null);
});

test("tool-loop-guards: a search of eight greps is not a storm", () => {
  const steps = Array.from({ length: 8 }, (_, i) =>
    callStep("search_content", { query: `pattern-${i}` }),
  );
  assert.equal(toolStormRun(steps, TOOL_STORM_LIMIT), null);
});

test("tool-loop-guards: three identical git_status calls are not a repeat", () => {
  // `git_status` was added because the role asks for the tree's state again
  // and again. Three identical calls are a role checking, not a role stuck.
  const steps = Array.from({ length: 3 }, () => callStep("git_status", {}));
  assert.equal(repeatedToolCallRun(steps, REPEATED_TOOL_CALL_LIMIT), null);
});

test("tool-loop-guards: a step that calls two tools is not a repetition", () => {
  const steps = Array.from({ length: 3 }, () => ({
    content: [
      { type: "tool-call", toolCallId: "c-1", toolName: "read_file", input: { path: "a.ts" } },
      { type: "tool-call", toolCallId: "c-2", toolName: "run_command", input: { argv: ["npm", "test"] } },
    ],
  }));
  assert.equal(repeatedToolCallRun(steps, REPEATED_TOOL_CALL_LIMIT), null);
  assert.equal(toolStormRun(steps, TOOL_STORM_LIMIT), null);
});

test("tool-loop-guards: an empty step breaks a storm run", () => {
  const steps = [
    ...Array.from({ length: 7 }, () => callStep("write_file", { path: "a.ts", content: "1" })),
    emptyStep(),
    callStep("write_file", { path: "a.ts", content: "2" }),
  ];
  assert.equal(toolStormRun(steps, TOOL_STORM_LIMIT), null);
});

// ---- Fingerprint edges -----------------------------------------------------

test("tool-loop-guards: fingerprintOf distinguishes an array from a joined string", () => {
  assert.notEqual(fingerprintOf(["a", "b"]), fingerprintOf(["a,b"]));
  assert.equal(fingerprintOf(["a", "b"]), fingerprintOf(["a", "b"]));
});

test("tool-loop-guards: fingerprintOf distinguishes null from undefined", () => {
  // A call with null arguments and a call with omitted arguments are
  // different calls, and a collision between them would be a false trip.
  assert.notEqual(fingerprintOf(null), fingerprintOf(undefined));
});

test("tool-loop-guards: fingerprintOf is stable across array element key order", () => {
  assert.equal(
    fingerprintOf([{ path: "a.ts", content: "x" }]),
    fingerprintOf([{ content: "x", path: "a.ts" }]),
  );
});

test("tool-loop-guards: truncateFingerprint keeps a refusal line short", () => {
  const long = "x".repeat(5000);
  const short = truncateFingerprint(long);
  assert.ok(short.length < 200, `expected a short refusal, got ${short.length} chars`);
  assert.match(short, /5000 chars/);
  assert.equal(truncateFingerprint("short"), "short");
});

// ---- Budget override edges -------------------------------------------------

test("tool-loop-guards: a zero override disables the budget", () => {
  assert.equal(timeBudgetMsForRole("implement", { DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT: "0" }), 0);
});

test("tool-loop-guards: a negative override is rejected", () => {
  assert.equal(
    timeBudgetMsForRole("implement", { DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT: "-5" }),
    ROLE_TIME_BUDGET_MS["implement"],
  );
});

test("tool-loop-guards: a non-integer override is rejected rather than truncated", () => {
  // `parseInt` would read "1e9" as 1 — a one-millisecond budget from a
  // value the operator meant as a billion. And "600_000" would read as 600.
  // `1e9` is rejected too: it is a whole number of milliseconds, but it is
  // not a plain decimal one, and `parseInt` reads it as 1.
  for (const value of ["600_000", "1.5", "600000ms", "  ", "1e", "0x10", "1e9"]) {
    assert.equal(
      timeBudgetMsForRole("implement", { DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT: value }),
      ROLE_TIME_BUDGET_MS["implement"],
      `override ${JSON.stringify(value)} must be rejected`,
    );
  }
});

test("tool-loop-guards: a plain decimal override is honoured", () => {
  assert.equal(
    timeBudgetMsForRole("implement", { DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT: "600000" }),
    600_000,
  );
  assert.equal(
    timeBudgetMsForRole("implement", { DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT: " 900000 " }),
    900_000,
  );
});

test("tool-loop-guards: an override applies to a role the table does not list", () => {
  // The env name is the uppercased role, so a role with a dash in it has no
  // reachable env name. A role with none does.
  assert.equal(timeBudgetMsForRole("some-new-role", {}), null);
  assert.equal(
    timeBudgetMsForRole("some_new_role", { DSF_TOOL_LOOP_BUDGET_MS_SOME_NEW_ROLE: "500" }),
    500,
  );
});

// ---- Null safety -----------------------------------------------------------

test("tool-loop-guards: the walkers tolerate a null step", () => {
  assert.deepEqual(observedToolCallsOf(null), []);
  assert.deepEqual(observedToolResultsOf(null), []);
  assert.equal(elapsedStepMs([null, { content: [] }]), 0);
});

// ---- End-to-end: the wall clock, the tool errors, the failed commit -------

/**
 * A stub model that emits `toolName` on every tool-phase round, with the
 * given arguments, and a distinct tool call id per round.
 */
function makeRepeatingFailingStub(
  toolName: string,
  input: unknown,
): { model: LanguageModel; phase1Calls: () => number } {
  let phase1 = 0;
  const model = {
    specificationVersion: "v4" as const,
    provider: "stub-repeating-failing",
    modelId: "stub/repeating-failing",
    supportedUrls: {} as Record<string, never>,
    generateId: () => "stub-id",
    async doGenerate(options: unknown = {}) {
      const opts = options as { responseFormat?: unknown };
      if (opts.responseFormat != null) {
        return {
          content: [{ type: "text" as const, text: '{"hello":"world"}' }],
          finishReason: { unified: "stop" as const },
          usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
          warnings: [],
        };
      }
      const callIndex = phase1;
      phase1 += 1;
      return {
        content: [
          {
            type: "tool-call" as const,
            toolCallId: `tc-${callIndex}`,
            toolName,
            input: JSON.stringify(input),
          },
        ],
        finishReason: { unified: "tool-calls" as const },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: [],
      };
    },
    async doStream() {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "text-start", id: "t1" });
          controller.enqueue({ type: "text-delta", id: "t1", delta: "{}" });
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
        response: { id: "stub", timestamp: new Date(), modelId: "stub/repeating-failing" },
      };
    },
  } as unknown as LanguageModel;
  return { model, phase1Calls: () => phase1 };
}

/** A tool that always fails, so the SDK records a `tool-error` part. */
function failingTool(toolName: string): ToolSet {
  return {
    [toolName]: tool({
      description: `always-failing ${toolName}`,
      inputSchema: z.object({}).passthrough(),
      // The explicit return type matters: an `execute` that only throws
      // infers `Promise<never>`, and the SDK's `tool()` overloads do not
      // resolve against that.
      execute: async (): Promise<{ ok: boolean }> => {
        throw new Error("the tool refused");
      },
    }),
  };
}

test("tool-loop-guards: a role whose tool keeps failing is refused by the error guard", async () => {
  // The SDK records a client tool that throws as a `tool-error` part. The
  // detector has to read THAT shape, not the provider-executed one, or it
  // never fires against DSF's tools.
  const { model, phase1Calls } = makeRepeatingFailingStub("write_file", { path: "a.ts" });
  const options: TypedToolLoopOptions = {
    model,
    tools: failingTool("write_file"),
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
    role: "implement",
  };
  await assert.rejects(
    () => runTypedToolLoop(options),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError, `expected a DispatchError, got ${String(err)}`);
      assert.equal(err.code, "TOOL_LOOP_BUDGET_EXHAUSTED");
      const cause = err.cause as { trigger?: string; tool?: string; count?: number };
      assert.equal(cause.trigger, "consecutive_tool_errors");
      assert.equal(cause.tool, "write_file");
      assert.equal(cause.count, 3);
      return true;
    },
  );
  assert.ok(
    phase1Calls() <= 3,
    `expected ≤ 3 tool-phase calls, got ${phase1Calls()}`,
  );
});

test("tool-loop-guards: a role whose tool keeps failing is NOT caught by the repeated-call guard", async () => {
  // The three calls have identical arguments, so the repeated-call guard
  // would trip on them too. The error guard is checked first, and its
  // diagnosis is the useful one: the tool is the problem, not the
  // repetition.
  const { model } = makeRepeatingFailingStub("write_file", { path: "a.ts" });
  const options: TypedToolLoopOptions = {
    model,
    tools: failingTool("write_file"),
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
    role: "implement",
  };
  await assert.rejects(
    () => runTypedToolLoop(options),
    (err: unknown) => {
      const cause = (err as DispatchError).cause as { trigger?: string };
      assert.notEqual(cause.trigger, "repeated_tool_call");
      return true;
    },
  );
});

test("tool-loop-guards: the wall-clock budget refuses the dispatch", async () => {
  const previous = process.env["DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT"];
  process.env["DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT"] = "1";
  try {
    // A model that takes a moment, so the step's wall clock exceeds the
    // one-millisecond budget the operator just set.
    let phase1 = 0;
    const model = {
      specificationVersion: "v4" as const,
      provider: "stub-slow",
      modelId: "stub/slow",
      supportedUrls: {} as Record<string, never>,
      generateId: () => "stub-id",
      async doGenerate(options: unknown = {}) {
        const opts = options as { responseFormat?: unknown };
        if (opts.responseFormat != null) {
          return {
            content: [{ type: "text" as const, text: '{"hello":"world"}' }],
            finishReason: { unified: "stop" as const },
            usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
            warnings: [],
          };
        }
        await new Promise((resolve) => setTimeout(resolve, 30));
        phase1 += 1;
        return {
          content: [
            {
              type: "tool-call" as const,
              toolCallId: `tc-${phase1}`,
              toolName: "write_file",
              input: JSON.stringify({ path: `file-${phase1}.ts` }),
            },
          ],
          finishReason: { unified: "tool-calls" as const },
          usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
          warnings: [],
        };
      },
      async doStream() {
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue({ type: "text-start", id: "t1" });
            controller.enqueue({ type: "text-delta", id: "t1", delta: "{}" });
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
          response: { id: "stub", timestamp: new Date(), modelId: "stub/slow" },
        };
      },
    } as unknown as LanguageModel;

    const options: TypedToolLoopOptions = {
      model,
      tools: noopTool("write_file"),
      instructions: "do the thing",
      prompt: "go",
      schema: SCHEMA,
      role: "implement",
    };
    await assert.rejects(
      () => runTypedToolLoop(options),
      (err: unknown) => {
        assert.ok(err instanceof DispatchError, `expected a DispatchError, got ${String(err)}`);
        assert.equal(err.code, "TOOL_LOOP_BUDGET_EXHAUSTED");
        const cause = err.cause as {
          trigger?: string;
          elapsed_ms?: number;
          budget_ms?: number;
          steps?: number;
        };
        assert.equal(cause.trigger, "wall_clock");
        assert.equal(cause.budget_ms, 1);
        assert.ok((cause.elapsed_ms ?? 0) >= 1, "the refusal reports the elapsed time");
        assert.equal(cause.steps, phase1);
        return true;
      },
    );
  } finally {
    if (previous === undefined) delete process.env["DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT"];
    else process.env["DSF_TOOL_LOOP_BUDGET_MS_IMPLEMENT"] = previous;
  }
});

test("tool-loop-guards: a refused create_commit does not exempt the dispatch from the guards", async () => {
  // The commit was ATTEMPTED and REFUSED. Nothing landed. The guards must
  // still fire, and the run must not reach the parse phase to produce an
  // envelope claiming a commit that does not exist.
  const { model, phase1Calls } = makeRepeatingFailingStub("create_commit", {
    message: "fix: implement FR-1",
  });
  const options: TypedToolLoopOptions = {
    model,
    tools: failingTool("create_commit"),
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
    role: "implement",
  };
  await assert.rejects(
    () => runTypedToolLoop(options),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError, `expected a DispatchError, got ${String(err)}`);
      const cause = err.cause as { trigger?: string; commit_calls?: number };
      assert.equal(cause.trigger, "consecutive_tool_errors");
      assert.equal(cause.commit_calls, 0);
      return true;
    },
  );
  assert.ok(phase1Calls() <= 3, `expected ≤ 3 tool-phase calls, got ${phase1Calls()}`);
});

// ---- The role wiring --------------------------------------------------------
//
// The subgraph test suites all use `stub-*` providers, which the
// `requireToolCall` check exempts. So the whole subgraph suite is blind to
// whether the six roles actually pass the precondition. These pins are at
// source level, in the style of the existing refine wiring pin.

const ROLE_SUBGRAPHS = [
  "triage",
  "research",
  "refine",
  "implement",
  "review",
  "verify",
] as const;

for (const role of ROLE_SUBGRAPHS) {
  test(`tool-loop-guards: the ${role} subgraph requires a tool call`, () => {
    const source = readFileSync(
      join(
        import.meta.dirname,
        `../../../lib/engine/langgraph/subgraphs/${role}.ts`,
      ),
      "utf8",
    );
    assert.match(
      source,
      /runTypedToolLoop\(\{[\s\S]*?requireToolCall: true,/i,
      `lib/engine/langgraph/subgraphs/${role}.ts must pass requireToolCall: true to runTypedToolLoop`,
    );
    assert.match(
      source,
      new RegExp(`runTypedToolLoop\\(\\{[\\s\\S]*?role: "${role}",`, "i"),
      `lib/engine/langgraph/subgraphs/${role}.ts must pass role: "${role}" to runTypedToolLoop`,
    );
  });
}

test("tool-loop-guards: the ci subgraph is exempt from the tool-call precondition", () => {
  // The ci role's tool loop is an EXPLAIN step over a deterministic result.
  // It has no tools and must not be required to call one.
  const source = readFileSync(
    join(import.meta.dirname, "../../../lib/engine/langgraph/subgraphs/ci.ts"),
    "utf8",
  );
  assert.doesNotMatch(
    source,
    /requireToolCall: true/,
    "lib/engine/langgraph/subgraphs/ci.ts must not require a tool call",
  );
});

test("tool-loop-guards: the merge role has no tool loop, so it has no budget", () => {
  // A budget for a role that never runs a tool loop could never fire, and
  // a table entry that cannot fire is a lie about the guard.
  const source = readFileSync(
    join(import.meta.dirname, "../../../lib/engine/langgraph/subgraphs/merge.ts"),
    "utf8",
  );
  assert.doesNotMatch(
    source,
    /runTypedToolLoop\(/,
    "lib/engine/langgraph/subgraphs/merge.ts must not run a tool loop",
  );
  assert.equal(ROLE_TIME_BUDGET_MS["merge"], undefined);
});

test("tool-loop-guards: NoToolCallError is a typed DispatchError", () => {
  // It used to be a plain `Error`, which surfaced as the generic
  // DISPATCH_FAILED. A consumer branching on `err.name` gets the specific
  // error; one branching on `err.code` gets the typed code. Both are
  // pinned here so the interaction cannot drift.
  const err = new NoToolCallError("the tool phase produced no tool calls");
  assert.equal(err.name, "NoToolCallError");
  assert.ok(err instanceof DispatchError);
  assert.equal(err.code, "TOOL_PHASE_NO_TOOL_CALL");
  assert.equal(err.role, "unspecified");
  assert.match(err.message, /TOOL_PHASE_NO_TOOL_CALL/);

  const named = new NoToolCallError("no tool calls", "triage");
  assert.equal(named.role, "triage");
});

test("tool-loop-guards: a failed READ does not count toward the error run", () => {
  // The research role's repo sweep probes paths, and some of them are
  // directories or missing files. Three consecutive unreadable paths in a
  // row is a survey doing its job — and a read that fails is not
  // something the role can fix by trying harder.
  //
  // The corridor run of 2026-10-22 found this the hard way: the research
  // dispatch was refused with "a `read_file` tool failing in 3 consecutive
  // steps", and the spec that came out had no research grounding in it at
  // all.
  const steps = [
    errorStep("read_file", { path: "node_modules" }),
    errorStep("read_file", { path: "src" }),
    errorStep("read_file", { path: "no-such-file.ts" }),
  ];
  assert.equal(consecutiveToolErrorRun(steps, 3), null);
  assert.equal(guardRefusalFor(steps, "research", 0), null);
});

test("tool-loop-guards: a failed WRITE still counts toward the error run", () => {
  const steps = [
    errorStep("write_file", { path: "a.ts", content: "1" }),
    errorStep("write_file", { path: "a.ts", content: "2" }),
    errorStep("write_file", { path: "a.ts", content: "3" }),
  ];
  const run = consecutiveToolErrorRun(steps, 3);
  assert.notEqual(run, null);
  assert.equal(run!.toolName, "write_file");
  assert.equal(run!.count, 3);
});

test("tool-loop-guards: a failed COMMAND still counts toward the error run", () => {
  const steps = [
    errorStep("run_command", { argv: ["git", "status"] }),
    errorStep("run_command", { argv: ["git", "status"] }),
    errorStep("run_command", { argv: ["git", "status"] }),
  ];
  const run = consecutiveToolErrorRun(steps, 3);
  assert.notEqual(run, null);
  assert.equal(run!.toolName, "run_command");
});

test("tool-loop-guards: a read error between two write errors breaks the run", () => {
  const steps = [
    errorStep("write_file", { path: "a.ts" }),
    errorStep("write_file", { path: "a.ts" }),
    errorStep("read_file", { path: "b.ts" }),
    errorStep("write_file", { path: "a.ts" }),
  ];
  assert.equal(consecutiveToolErrorRun(steps, 3), null);
});
