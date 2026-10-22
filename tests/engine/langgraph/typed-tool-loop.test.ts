// F3 (triage-hallucination fix): `requireToolCall` precondition in the
// shared two-phase typed tool loop (ADR-0026). Production providers must
// produce at least one tool call in the tool phase; cassette/stub providers are
// exempted so hand-authored fixtures keep passing.
//
// Ticket 04 (Refine Sub-agent todo-loop budget pressure): the dispatcher
// must short-circuit the tool phase when the run of consecutive planning
// steps (steps whose tool calls are all `write_todo`) exceeds the bound and
// emit a parse-phase directive instructing the
// model to write the spec via `write` directly. The predicate lives at
// `isWriteTodoLoopExhausted` and the directive builder at
// `parsePhasePromptAfterWriteTodoLoop`.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  isWriteTodoLoopExhausted,
  NoToolCallError,
  parsePhasePromptAfterWriteTodoLoop,
  runTypedToolLoop,
  STEP_CEILING,
  WRITE_TODO_LOOP_LIMIT,
  type TypedToolLoopOptions,
} from "../../../lib/engine/langgraph/typed-tool-loop.ts";
import { DispatchError } from "../../../lib/engine/dispatch-error.ts";
import { RoleEnvelopeSchema } from "../../../lib/engine/envelope_impl/schemas.ts";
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

// Multi-call step: one generation can carry several parallel tool calls
// (the AI SDK's `StepResult.toolCalls` is an array). The planning-step rule
// must treat a step whose calls are all `write_todo` as one planning round
// and any mixed step as a run break.
function writeTodoCallsStep(toolNames: string[]): {
  content: unknown[];
  toolCalls: unknown[];
} {
  return {
    content: toolNames.map((toolName, i) => ({
      type: "tool-call",
      toolName,
      toolCallId: `tc-${toolName}-${i}`,
      input: "{}",
    })),
    toolCalls: toolNames.map((toolName) => ({ toolName })),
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

test("isWriteTodoLoopExhausted: returns true when consecutive count exceeds the limit", () => {
  // The predicate requires count > N, so the kill comes on step N+1. The
  // dispatcher must stop the tool phase there, before the model burns more
  // planning text on tool-call rounds.
  const atLimit = Array.from({ length: WRITE_TODO_LOOP_LIMIT }, () =>
    writeTodoStep("write_todo"),
  );
  assert.equal(
    isWriteTodoLoopExhausted(atLimit),
    false,
    "the bound itself must not fire; a legitimate run may reach it",
  );
  const pastLimit = Array.from({ length: WRITE_TODO_LOOP_LIMIT + 1 }, () =>
    writeTodoStep("write_todo"),
  );
  assert.equal(isWriteTodoLoopExhausted(pastLimit), true);
});

// Ticket `write-todo-loop-consecutive-counting/01` (sweep
// qa-e2e-quick-2026-10-19-rerun, ticket 03 implement dispatch): the guard
// counted write_todo calls CUMULATIVELY, so the Implement agent's Library
// grounding (one planning item per external dependency) crossed the bound
// of 4 while interleaved with real work and the dispatch died with
// TOOL_LOOP_BUDGET_EXHAUSTED. The constant's own comment states the bound
// targets "a sustained run of pure planning calls" and its empirical basis
// is "≥ 5 consecutive write_todo calls". Planning interleaved with other
// tool calls must not trip the guard.
test("isWriteTodoLoopExhausted: interleaved write_todo calls do not trip the guard (write-todo-loop-consecutive-counting/01)", () => {
  const steps = [
    writeTodoStep("write_todo"),
    writeTodoStep("write_todo"),
    writeTodoStep("read"),
    writeTodoStep("write_todo"),
    writeTodoStep("run_tests"),
    writeTodoStep("write_todo"),
    writeTodoStep("write_todo"),
    writeTodoStep("write_file"),
  ];
  assert.equal(
    isWriteTodoLoopExhausted(steps),
    false,
    "write_todo calls interleaved with other tools must not exhaust the planning budget",
  );
});

// Same ticket: the counting unit is the PLANNING STEP, not the call. A
// generation can carry several parallel `write_todo` calls — the Implement
// agent records one grounding item per external dependency, and the
// Resolved Libraries list is capped at 5 — and a call-level run count
// killed that dispatch with the same refusal the ticket was filed against.
test("isWriteTodoLoopExhausted: parallel write_todo calls in one step are one planning step (write-todo-loop-consecutive-counting/01)", () => {
  const steps = [writeTodoCallsStep(["write_todo", "write_todo", "write_todo", "write_todo", "write_todo"])];
  assert.equal(
    isWriteTodoLoopExhausted(steps),
    false,
    "five parallel write_todo calls in one generation must count as one planning step",
  );
});

// The live failure, replayed step for step from the sweep log
// (`rerun3-t11-b.log`): the dispatch died at step 12 with two consecutive
// pure planning steps. Under the step-based rule it must not trip.
test("isWriteTodoLoopExhausted: the live implement failure trace does not trip the guard (write-todo-loop-consecutive-counting/01)", () => {
  const steps = [
    writeTodoCallsStep(["run_tests", "write_todo", "write_todo"]),
    writeTodoCallsStep(["write_todo", "write_todo"]),
    writeTodoCallsStep(["write_todo"]),
  ];
  assert.equal(
    isWriteTodoLoopExhausted(steps),
    false,
    "the live trace (two consecutive planning steps) must not exhaust the planning budget",
  );
});

// A step that mixes planning with real work breaks the planning run, in
// either intra-step order.
test("isWriteTodoLoopExhausted: a mixed step breaks the planning run (write-todo-loop-consecutive-counting/01)", () => {
  const steps = [
    writeTodoCallsStep(["write_todo"]),
    writeTodoCallsStep(["write_todo", "read"]),
    writeTodoCallsStep(["write_todo"]),
    writeTodoCallsStep(["write_todo", "read"]),
    writeTodoCallsStep(["write_todo"]),
    writeTodoCallsStep(["write_todo", "read"]),
    writeTodoCallsStep(["write_todo"]),
    writeTodoCallsStep(["write_todo", "read"]),
    writeTodoCallsStep(["write_todo"]),
  ];
  assert.equal(
    isWriteTodoLoopExhausted(steps),
    false,
    "runs of exactly the limit broken by mixed steps must not trip the guard",
  );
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
  // When the todo-loop early-exit fires in the REFINE role, the dispatcher
  // short-circuits with a directive instructing the model to skip further
  // planning and write the spec directly via the `write` tool (the parse
  // phase carries no tools — the directive is informational and tells the
  // model what the envelope must claim).
  const defaultPrompt = "Return your final typed envelope as a single JSON object.";
  const out = parsePhasePromptAfterWriteTodoLoop({
    exhausted: true,
    defaultPrompt,
    role: "refine",
  });
  assert.match(out, /write_todo/);
  assert.match(out, /write the spec/);
  // The base finalize instruction must remain present so the schema-bound
  // emission contract is unchanged.
  assert.match(out, /final typed envelope/);
  // The refine directive keeps its role-specific wording: the refine
  // role's terminal action is the spec write, referenced via the
  // `{{SPEC_PATH}}` placeholder marker.
  assert.match(out, /SPEC_PATH/);
});

// Ticket `write-todo-directive-leak/01` (sweep qa-e2e-quick-2026-10-19-rerun,
// bug 04): the refine-specific budget directive leaked into a live T11
// IMPLEMENT dispatch whose Library-grounding step tripped the
// `write_todo` ceiling. The implement agent correctly refused the
// role-conflicting directive ("I am the Implement Sub-agent, not Refine")
// and burned a dispatch on an honest T12. Non-refine roles must receive a
// role-neutral directive that never names a refine run or `{{SPEC_PATH}}`.
test("parsePhasePromptAfterWriteTodoLoop: non-refine role gets a role-neutral directive (write-todo-directive-leak/01)", () => {
  const defaultPrompt = "Return your final typed envelope as a single JSON object.";
  for (const role of ["implement", "review", undefined]) {
    const out = parsePhasePromptAfterWriteTodoLoop({
      exhausted: true,
      defaultPrompt,
      role,
    });
    assert.match(out, /write_todo/);
    assert.match(out, /terminal action your role prompt defines/);
    assert.match(out, /final typed envelope/);
    assert.doesNotMatch(out, /SPEC_PATH/);
    assert.doesNotMatch(out, /refine/);
    assert.doesNotMatch(out, /write the spec/);
  }
});

// Wiring pin (write-todo-directive-leak/01 review finding 2): the gate
// inside `parsePhasePromptAfterWriteTodoLoop` selects on
// `opts.role === "refine"`, so the refine subgraph must actually pass
// `role: "refine"` to `runTypedToolLoop` — an omitted option silently
// routes refine to the role-neutral directive, reintroducing the ceiling
// regression bug 04's original fix targeted. Pin the wiring at source
// level (same pattern as the STEP_CEILING cross-site pin).
test("refine subgraph passes role: \"refine\" to runTypedToolLoop (write-todo-directive-leak/01)", () => {
  const source = readFileSync(
    join(import.meta.dirname, "../../../lib/engine/langgraph/subgraphs/refine.ts"),
    "utf8",
  );
  assert.match(
    source,
    /runTypedToolLoop\(\{[\s\S]*?role: "refine",/i,
    "lib/engine/langgraph/subgraphs/refine.ts must pass role: \"refine\" to runTypedToolLoop",
  );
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

test("WRITE_TODO_LOOP_LIMIT: 8, twice the longest legitimate observation", () => {
  // corridor-2026-10-22/11: the original bound (4, from one observation in a
  // bug report) sat ON the legitimate ceiling. The corridor run of
  // 2026-10-22 measured a review role using four consecutive planning steps
  // while grounding one item per library — one step short of the kill — and
  // an implement dispatch on the same ticket was killed at five with a
  // nearly-complete envelope in hand. Every budget in this program is at
  // least twice the longest legitimate observation for its role.
  assert.equal(WRITE_TODO_LOOP_LIMIT, 8);
  const longestLegitimateObservation = 4;
  assert.ok(
    WRITE_TODO_LOOP_LIMIT >= 2 * longestLegitimateObservation,
    "the planning bound must leave room for a legitimate grounded role",
  );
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

// ---- Bug 05 follow-up (qa-e2e-quick-2026-10-19 ticket 01): typed failure ---
//
// The two terminal paths of the tool loop were surfaced as the same generic
// `DISPATCH_FAILED` verb refusal: (a) step-ceiling exhaustion with zero
// create_commit calls threw a plain `Error` with an overridden `name`; (b) a
// parse-phase `NoObjectGeneratedError` that also failed the corrective round
// (or had no corrective prompt) propagated raw, leaking AI-SDK text without
// the role name. The live sweep's newer failure family — the same item the
// sweep saw twice on Ornith-1.5-35B (20 min per wasted attempt) — is pinned
// by the three tests below as typed `DispatchError`s.

// Stub model whose tool phase ALWAYS emits a `read_file` tool call, so the
// loop only ends on the `stepCountIs(40)` ceiling. The parse phase returns
// `textForPhase2` for every parse call.
// The stub alternates between the named tools and varies its arguments.
//
// It has to: the anti-thrash guards (implementation-ground-truth/02) fire
// on a repeated identical call and on a run of one tool, and both would
// otherwise pre-empt the step ceiling this stub exists to reach. A run that
// keeps working — alternating tools, changing arguments — is the only run
// that should arrive at the ceiling.
function makeCeilingStub(textForPhase2: string, toolNames: readonly string[]): {
  model: LanguageModel;
  phase2Calls: () => number;
} {
  let phase2 = 0;
  let step = 0;
  const model = {
    specificationVersion: "v4" as const,
    provider: "stub-ceiling-loop",
    modelId: "stub/ceiling-loop",
    supportedUrls: {} as Record<string, never>,
    generateId: () => "stub-id",
    async doGenerate(options: unknown = {}) {
      const opts = options as { responseFormat?: unknown };
      if (opts.responseFormat != null) {
        phase2 += 1;
        return {
          content: [{ type: "text" as const, text: textForPhase2 }],
          finishReason: { unified: "stop" as const },
          usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
          warnings: [],
        };
      }
      const toolName = toolNames[step % toolNames.length]!;
      const callIndex = step;
      step += 1;
      return {
        content: [
          {
            type: "tool-call" as const,
            toolCallId: `tc-${callIndex}`,
            toolName,
            input: JSON.stringify({ step: callIndex }),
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
          controller.close();
        },
      });
      return {
        stream,
        response: { id: "stub", timestamp: new Date(), modelId: "stub/ceiling-loop" },
      };
    },
  } as unknown as LanguageModel;
  return { model, phase2Calls: () => phase2 };
}

function noopNamedTool(name: string): ToolSet {
  return {
    [name]: tool({
      description: "no-op tool for typed-tool-loop tests",
      inputSchema: z.object({}).passthrough(),
      execute: async () => ({ ok: true }),
    }),
  };
}

test("typed-tool-loop: step-ceiling exhaustion with zero commits is a typed DispatchError", async () => {
  // Failure mode (a): the tool phase burns the full stepCountIs(40) ceiling
  // without ever calling create_commit, then the parse phase fails. The
  // classification fires BEFORE the corrective round (a corrective prompt
  // cannot summon a commit that never happened), so exactly one parse
  // call runs (the loop's terminal parse; classification happens in the
  // catch of conclude()) and no corrective round is spent. The sweep
  // wasted ~20 min on plain-Error budget exhaustions that a verb-level
  // code would have triaged on sight.
  const { model, phase2Calls } = makeCeilingStub("not json", [
    "read_file",
    "list_files",
  ]);
  const options: TypedToolLoopOptions = {
    model,
    tools: { ...noopNamedTool("read_file"), ...noopNamedTool("list_files") },
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
    role: "implement",
  };
  await assert.rejects(
    () => runTypedToolLoop(options),
    (err: unknown) => {
      if (!(err instanceof DispatchError)) return false;
      const budget = err as DispatchError;
      const cause = budget.cause as {
        trigger?: string;
        steps?: number;
        commit_calls?: number;
      } | undefined;
      return (
        budget.code === "TOOL_LOOP_BUDGET_EXHAUSTED" &&
        budget.role === "implement" &&
        cause?.trigger === "step_ceiling" &&
        cause?.steps === STEP_CEILING &&
        cause?.commit_calls === 0 &&
        /budget exhausted.*steps=\d+ commit_calls=0/.test(budget.message) &&
        // Ticket `envelope-parse-failure-diagnostics/01`: the budget paths
        // carry the same bounded raw-output diagnostics as the parse refusal.
        budget.message.includes("raw output excerpt:")
      );
    },
    "step-ceiling exhaustion with zero commits must throw a typed TOOL_LOOP_BUDGET_EXHAUSTED DispatchError carrying trigger/steps/commit_calls",
  );
  assert.equal(
    phase2Calls(),
    1,
    "exactly the terminal parse call runs; no corrective round after step-ceiling classification",
  );
});

test("typed-tool-loop: write_todo exhaustion + failed corrective round is a typed budget DispatchError", async () => {
  // Failure mode (a′): write_todo exhaustion tripped the tool-phase
  // short-circuit, then BOTH parse attempts failed. Previously the catch
  // skipped budget classification when write-todo exhaustion was true and
  // the raw `NoObjectGeneratedError` propagated; now it classifies as the
  // budget error with the write_todo_loop trigger. The corrective round
  // still runs before classification (asymmetry with the step-ceiling path
  // is intentional: a spec-write omission is repairable, a missing commit
  // is not).
  const { model, phase2Calls } = makeWriteTodoLoopStub(20, "not json");
  const options: TypedToolLoopOptions = {
    model,
    tools: noopWriteTodoTool(),
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
    correctivePrompt: "re-emit the envelope",
    role: "implement",
  };
  await assert.rejects(
    () => runTypedToolLoop(options),
    (err: unknown) => {
      if (!(err instanceof DispatchError)) return false;
      const budget = err as DispatchError;
      const cause = budget.cause as {
        trigger?: string;
        steps?: number;
        commit_calls?: number;
      } | undefined;
      return (
        budget.code === "TOOL_LOOP_BUDGET_EXHAUSTED" &&
        cause?.trigger === "write_todo_loop" &&
        /write_todo budget exhausted/.test(budget.message) &&
        budget.message.includes("raw output excerpt:")
      );
    },
    "write_todo exhaustion with a failed corrective round must throw a typed TOOL_LOOP_BUDGET_EXHAUSTED DispatchError",
  );
  assert.equal(phase2Calls(), 2, "initial parse + corrective round must both have run");
});

test("typed-tool-loop: double parse failure is a typed ENVELOPE_PARSE_FAILED DispatchError", async () => {
  // Failure mode (b): the parse phase AND its corrective round both failed
  // schema validation, and neither budget trigger fired. The raw AI-SDK
  // message (which the /No object generated/ regexes in implement.test.ts
  // and review.test.ts match on the subgraph surface) is preserved inside
  // the DispatchError reason so those pins keep passing.
  const { model, phase2Calls } = makeWriteTodoLoopStub(2, "not json");
  const options: TypedToolLoopOptions = {
    model,
    tools: noopWriteTodoTool(),
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
    correctivePrompt: "re-emit the envelope",
    role: "implement",
  };
  await assert.rejects(
    () => runTypedToolLoop(options),
    (err: unknown) => {
      if (!(err instanceof DispatchError)) return false;
      const parse = err as DispatchError;
      const cause = parse.cause as { corrective_rounds?: number } | undefined;
      return (
        parse.code === "ENVELOPE_PARSE_FAILED" &&
        parse.role === "implement" &&
        cause?.corrective_rounds === 1 &&
        /No object generated/.test(parse.message) &&
        /corrective/.test(parse.message)
      );
    },
    "double parse failure must throw a typed ENVELOPE_PARSE_FAILED DispatchError carrying the AI-SDK message",
  );
  assert.equal(phase2Calls(), 2, "initial parse + corrective round must both have run");
});

test("typed-tool-loop: parse failure with no corrective prompt stays a typed ENVELOPE_PARSE_FAILED DispatchError", async () => {
  // Without a corrective section the parse failure still propagates (one
  // re-prompt is the only resource available), but as the typed DispatchError
  // with corrective_rounds = 0 — the verb refusal names the code either way
  // and the role is pasted to the operator without digging through prose.
  const { model } = makeTextOnlyModel(["not json"], "stub-no-corrective");
  const options: TypedToolLoopOptions = {
    model,
    tools: {},
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
    role: "triage",
  };
  await assert.rejects(
    () => runTypedToolLoop(options),
    (err: unknown) => {
      if (!(err instanceof DispatchError)) return false;
      const parse = err as DispatchError;
      const cause = parse.cause as { corrective_rounds?: number } | undefined;
      return (
        parse.code === "ENVELOPE_PARSE_FAILED" &&
        parse.role === "triage" &&
        cause?.corrective_rounds === 0 &&
        /No object generated/.test(parse.message)
      );
    },
    "parse failure without a corrective prompt must throw a typed ENVELOPE_PARSE_FAILED DispatchError with corrective_rounds=0",
  );
});
// Ticket `envelope-parse-failure-diagnostics/01` (sweep
// qa-e2e-quick-2026-10-19-rerun): a parse-phase schema rejection used to
// surface as "No object generated: response did not match schema." with no
// view of what the model produced. The refusal must carry an excerpt of the
// raw output AND the schema issue paths — the AI SDK wraps the zod error
// one level down (TypeValidationError.cause), so the issue list has to be
// unwrapped from the cause chain.
test("typed-tool-loop: a schema rejection surfaces the raw output and the schema issues (envelope-parse-failure-diagnostics/01)", async () => {
  const rawText = '{"kind":"implement","implement_analysis":{"commit_sha":null}}';
  const { model } = makeTextOnlyModel([rawText], "stub-raw-output");
  const options: TypedToolLoopOptions = {
    model,
    tools: {},
    instructions: "do the thing",
    prompt: "go",
    schema: SCHEMA,
    role: "implement",
  };
  await assert.rejects(
    () => runTypedToolLoop(options),
    (err: unknown) => {
      if (!(err instanceof DispatchError)) return false;
      const message = err.message;
      return (
        err.code === "ENVELOPE_PARSE_FAILED" &&
        message.includes("raw output excerpt:") &&
        message.includes("implement_analysis") &&
        message.includes("schema issues:") &&
        // The schema is `z.object({ hello: z.string() })` — the issue path
        // must name the offending field, not just echo the raw text.
        message.includes("hello")
      );
    },
    "the refusal must carry an excerpt of the raw model output and the schema issue paths",
  );
});

// Same ticket, second shape: the role envelope schema declares a dozen flat
// frame fields, so a partial envelope reports every missing frame field
// before the one malformed nested field. The issue summary must rank nested
// paths first — otherwise the offending nested field is buried under frame
// noise and the operator still cannot see the defect. The payload below is
// structurally complete and violates only the cross-field invariant
// (`scope_change: false` with a null `commit_sha`), which is the defect the
// zod refine reports.
test("typed-tool-loop: the issue summary names the nested offending field, not the frame noise (envelope-parse-failure-diagnostics/01)", async () => {
  const rawText = JSON.stringify({
    operation_id: "op-1",
    ticket_id: ".scratch/todo-app/issues/03-fr-1-cli.md",
    agent: "dsf-implement",
    status: "succeeded",
    proposed_state: "ready-for-ci",
    current_state_observed: "ready-to-implement",
    reason: "implementation landed",
    output_artifacts: [],
    evidence_refs: [],
    warnings: [],
    errors: [],
    created_at: "2026-10-20T00:00:00Z",
    kind: "implement",
    implement_analysis: {
      commit_sha: null,
      spec_version: "1.0.0",
      acceptance_criteria_version: "1.0.0",
      files_changed: [],
      tests_added: [],
      known_limitations: [],
      scope_change: false,
      scope_change_reason: null,
    },
  });
  const { model } = makeTextOnlyModel([rawText], "stub-partial-envelope");
  const options: TypedToolLoopOptions = {
    model,
    tools: {},
    instructions: "do the thing",
    prompt: "go",
    schema: RoleEnvelopeSchema["implement"],
    role: "implement",
  };
  await assert.rejects(
    () => runTypedToolLoop(options),
    (err: unknown) => {
      if (!(err instanceof DispatchError)) return false;
      return (
        err.code === "ENVELOPE_PARSE_FAILED" &&
        err.message.includes("schema issues:") &&
        err.message.includes("implement_analysis") &&
        err.message.includes("mutually consistent")
      );
    },
    "the refusal must name the nested offending field",
  );
});

// --- the step cost trace (ticket `implementation-ground-truth/01`) -------
//
// The wall clock is the budget that matters on a local model: every step
// re-prefills the whole conversation, and the model's own output dominates
// the step, so a step count is a poor proxy for cost. The trace is the only
// window into a dispatch's cost, and it reported step numbers and tool
// names and nothing else.

async function captureTrace(
  run: () => Promise<unknown>,
): Promise<string[]> {
  const original = process.env["DSF_TRACE_TOOL_LOOP"];
  process.env["DSF_TRACE_TOOL_LOOP"] = "1";
  const chunks: string[] = [];
  const originalWrite = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  }) as typeof process.stderr.write;
  try {
    await run();
  } finally {
    process.stderr.write = originalWrite;
    if (original === undefined) delete process.env["DSF_TRACE_TOOL_LOOP"];
    else process.env["DSF_TRACE_TOOL_LOOP"] = original;
  }
  return chunks.join("").split("\n").filter((line) => line.length > 0);
}

test("typed-tool-loop: the trace reports the step's cost and the run's cost so far", async () => {
  const { model } = makeTextOnlyModel(['{"hello": "world"}'], "openai");
  const lines = await captureTrace(() =>
    runTypedToolLoop({
      model,
      tools: {},
      instructions: "do the thing",
      prompt: "go",
      schema: SCHEMA,
    }),
  );
  const stepLine = lines.find((l) => l.startsWith("[typed-tool-loop] step "));
  assert.ok(stepLine !== undefined, `expected a step trace line, got ${JSON.stringify(lines)}`);
  assert.match(stepLine!, /t=\d+ms/, "the step's own duration");
  assert.match(stepLine!, /cum=\d+ms/, "the run's cumulative duration");
  assert.match(stepLine!, /model=\d+ms/, "the model's share of the step");
  assert.match(stepLine!, /tools=\d+ms/, "the tools' share of the step");
  assert.match(stepLine!, /in=\d+ out=\d+/, "the step's token counts");
  // The pre-existing fields survive.
  assert.match(stepLine!, /finish=/);
  assert.match(stepLine!, /tools=\(none\)/);
});

test("typed-tool-loop: the trace's cumulative figure advances by the step's duration", async () => {
  const { model } = makeTextOnlyModel(['{"hello": "world"}'], "openai");
  const lines = await captureTrace(() =>
    runTypedToolLoop({
      model,
      tools: {},
      instructions: "do the thing",
      prompt: "go",
      schema: SCHEMA,
    }),
  );
  const stepLine = lines.find((l) => l.startsWith("[typed-tool-loop] step "));
  assert.ok(stepLine !== undefined);
  const step = Number(/t=(\d+)ms/.exec(stepLine!)![1]);
  const cumulative = Number(/cum=(\d+)ms/.exec(stepLine!)![1]);
  assert.ok(cumulative >= step, `cumulative ${cumulative} must be at least the step ${step}`);
});

test("typed-tool-loop: without the trace flag no timing is written", async () => {
  const original = process.env["DSF_TRACE_TOOL_LOOP"];
  delete process.env["DSF_TRACE_TOOL_LOOP"];
  const chunks: string[] = [];
  const originalWrite = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  }) as typeof process.stderr.write;
  try {
    const { model } = makeTextOnlyModel(['{"hello": "world"}'], "openai");
    await runTypedToolLoop({
      model,
      tools: {},
      instructions: "do the thing",
      prompt: "go",
      schema: SCHEMA,
    });
  } finally {
    process.stderr.write = originalWrite;
    if (original !== undefined) process.env["DSF_TRACE_TOOL_LOOP"] = original;
  }
  assert.ok(
    !chunks.join("").includes("[typed-tool-loop] step"),
    "the trace is behind the flag",
  );
});
