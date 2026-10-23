// Two-phase typed tool loop (ADR-0026). llama.cpp (Lemonade) cannot serve
// `tools` + `response_format` on the same model request (grammar compile
// failure: 400 in 0.0s). The fix is structural: the wire shape the model
// sees is split into two phases, each carrying exactly one of those
// fields.
//
//   Tool phase: ToolLoopAgent with `tools` + `instructions`, NO `output`.
//            `response_format` is absent ⇒ the server compiles a plain
//            chat-completion grammar and the tool loop runs end-to-end.
//   Parse phase: generateText with `output: Output.object({ schema: <flat
//            per-role arm> })`, NO `tools`. `response_format` is the
//            only structured field on the wire; the model emits a typed
//            envelope parsed in one step.
//
// `responseMessages` from the tool loop carries only assistant/tool
// messages (no system, no original user prompt). The parse phase re-attaches
// `system: instructions` and appends a final user instruction so the
// model can resolve the schema.
//
// Parse failure in the parse phase (NoObjectGeneratedError) is the single
// contract boundary the dispatch relies on: a malformed / wrong-kind /
// out-of-shape emission surfaces immediately, no repair loop, no silent
// fallback. The optional `correctivePrompt?` re-runs the parse phase once with
// a corrective user message appended — this is the single re-prompt
// available before the dispatch refuses.
//
// Each phase is wrapped in `withTransientRetry` independently so a
// transient TIMEOUT / RATE_LIMITED in either phase retries with
// exponential backoff; non-transient errors propagate so the dispatch
// can map them to a typed `DispatchError`.
import {
  NoObjectGeneratedError,
  Output,
  ToolLoopAgent,
  generateText,
  stepCountIs,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
} from "ai";
import type { z } from "zod";

import { withTransientRetry } from "./transient-retry.ts";
import {
  contextSizesOf,
  formatContextSizes,
  sumContextSizes,
  type ContextSizes,
} from "./context-accounting.ts";
import {
  compactToolResults,
  compactionOptionsFromEnv,
} from "./context-compaction.ts";
import {
  formatToolFailure,
  toolFailuresOf,
} from "./tool-failures.ts";
import {
  consecutiveToolErrorRun,
  CONSECUTIVE_TOOL_ERROR_LIMIT,
  guardRefusalFor,
  hasLandedToolCall,
  isWallClockBudgetExhausted,
  landedToolCallCount,
  REPEATED_TOOL_CALL_LIMIT,
  repeatedToolCallRun,
  timeBudgetMsForRole,
  toolStormRun,
  TOOL_STORM_LIMIT,
} from "./tool-loop-guards.ts";
import { DispatchError } from "../dispatch-error.ts";
import { getOpenAIOutputLimit } from "../../ai/provider.ts";

/**
 * Thrown by `runTypedToolLoop` when `requireToolCall: true` and the tool phase
 * completed without any `role: 'tool'` message in `responseMessages`.
 *
 * Roles that have a precondition on a tool call (triage: read_file on
 * the ticket body) surface this as a typed failure rather than letting
 * the agent emit an envelope based on guesswork. The orchestrator's
 * body_quote guard is the last-line check; this guard catches the
 * upstream cause.
 */
export class NoToolCallError extends DispatchError {
  override readonly name = "NoToolCallError";
  constructor(message: string, role: string = "unspecified") {
    super("TOOL_PHASE_NO_TOOL_CALL", role, message, { trigger: "no_tool_call" });
  }
}

export interface TypedToolLoopOptions<S extends z.ZodType = z.ZodType> {
  /** Model used for both phases. */
  model: LanguageModel;
  /** Role tools available to the agent in the tool phase. Tools are absent in the parse phase. */
  tools: ToolSet;
  /** System instructions for both phases. Re-attached in the parse phase because
   *  `responseMessages` does not include the system message. */
  instructions: string;
  /** User prompt for the tool phase. Carries the role's TOOL_LOOP_PROMPT shape. */
  prompt: string;
  /** Flat per-role envelope schema. The parse phase parses the model's emission
   *  against this single object schema (ADR-0026 §3). */
  schema: S;
  /** Optional transient-retry config (TIMEOUT / RATE_LIMITED). */
  retry?: { retryDelayMs?: number };
  /** Optional final user instruction appended to the parse-phase messages
   *  before the schema is resolved. If absent, a default
   *  "finalize" instruction is used. */
  finalizePrompt?: string;
  /** Optional corrective prompt: re-runs the parse phase once with this appended
   *  when the first parse-phase call fails with `NoObjectGeneratedError`.
   *  Without it, parse failure propagates and the dispatch refuses. */
  correctivePrompt?: string;
  /** When true, the tool phase must produce at least one `role: 'tool'` message
   *  in `responseMessages`. Absent or false → no tool-call precondition.
   *  Used by roles whose downstream guard (e.g. triage's body_quote
   *  verbatim check) requires a real read of the ticket body. */
  requireToolCall?: boolean;
  /** Bug 05 fix: role hint forwarded to `getOpenAIOutputLimit(role)` so
   *  per-role env overrides (`DSF_OPENAI_MAX_OUTPUT_TOKENS_<ROLE>`)
   *  apply. The review role's envelope can exceed the default on a
   *  non-trivial diff; a per-role override lets the loop pick a
   *  larger budget without raising the global ceiling. */
  role?: string;
}

const DEFAULT_FINALIZE_PROMPT =
  "Return your final typed envelope as a single JSON object that satisfies the required schema. No prose, no markdown, no code fences.";

// Ticket `envelope-parse-failure-diagnostics/01` (sweep
// qa-e2e-quick-2026-10-19-rerun): a parse-phase schema rejection used to
// surface as "No object generated: response did not match schema." with no
// view of what the model produced, so a dispatch that landed the work but
// emitted a malformed envelope was undebuggable. The AI SDK's
// `NoObjectGeneratedError` carries the raw text and the zod cause; surface
// both, bounded.
//
// The refusal message always carries a bounded excerpt (the verbs write
// one JSON refusal line to stderr and the drive verb parses the first
// stderr line, so extra stderr output must stay behind the trace flag); the
// full raw text goes to stderr when tracing is enabled.
//
// Ordering note for operators: with `DSF_TRACE_TOOL_LOOP=1` the trace lines
// (tool-phase steps and this dump) come BEFORE the refusal JSON line, so the
// drive verb's first-stderr-line parse only holds with the flag off.
const RAW_OUTPUT_LOG_LIMIT = 2000;
const RAW_OUTPUT_EXCERPT_LIMIT = 200;
const SCHEMA_ISSUE_LIMIT = 25;
const SCHEMA_ISSUE_MESSAGE_LIMIT = 160;

function schemaIssueSummary(cause: unknown): string {
  // The AI SDK's `NoObjectGeneratedError.cause` is a `TypeValidationError`
  // whose own `cause` is the zod error, so the issue list sits one or more
  // levels down the chain. Walk it (bounded depth) instead of assuming the
  // taxonomy.
  let current: unknown = cause;
  for (let depth = 0; depth <= 3; depth++) {
    if (current === null || typeof current !== "object") return "";
    const issues = (current as { issues?: unknown }).issues;
    if (Array.isArray(issues)) {
      // Rank nested paths first: the role schemas declare a dozen flat frame
      // fields, so a partial envelope reports every missing frame field
      // before the one genuinely malformed nested field (the frame noise
      // buried `implement_analysis.commit_sha` under the cap).
      const ranked = [...issues].sort((a, b) => {
        const depthOf = (issue: unknown): number => {
          const path = (issue as { path?: unknown }).path;
          return Array.isArray(path) ? path.length : 0;
        };
        return depthOf(b) - depthOf(a);
      });
      const lines: string[] = [];
      for (const issue of ranked.slice(0, SCHEMA_ISSUE_LIMIT)) {
        const candidate = issue as { path?: unknown; message?: unknown };
        const path = Array.isArray(candidate.path)
          ? candidate.path
              .map((segment) =>
                typeof segment === "symbol" ? segment.toString() : String(segment),
              )
              .join(".")
          : "";
        const message =
          typeof candidate.message === "string"
            ? candidate.message.slice(0, SCHEMA_ISSUE_MESSAGE_LIMIT)
            : "";
        const line = path && message ? `${path}: ${message}` : path || message;
        if (line) lines.push(line);
      }
      const omitted = ranked.length - lines.length;
      if (omitted > 0) lines.push(`(+${omitted} more issues)`);
      return lines.join("; ");
    }
    current = (current as { cause?: unknown }).cause;
  }
  return "";
}

interface EnvelopeParseDiagnostics {
  /** Bounded, whitespace-collapsed excerpt of the raw model output. */
  excerpt: string;
  /** Bounded summary of the schema mismatch (`path: message`). */
  issues: string;
  /** The raw model output, bounded for logging. */
  rawText: string;
}

function envelopeParseDiagnostics(err: unknown): EnvelopeParseDiagnostics {
  const raw = (err as { text?: unknown } | undefined)?.text;
  const rawText = typeof raw === "string" ? raw : "";
  return {
    excerpt: rawText.slice(0, RAW_OUTPUT_EXCERPT_LIMIT).replace(/\s+/g, " "),
    issues: schemaIssueSummary((err as { cause?: unknown } | undefined)?.cause),
    rawText: rawText.slice(0, RAW_OUTPUT_LOG_LIMIT),
  };
}

function logEnvelopeParseFailure(
  role: string,
  diagnostics: EnvelopeParseDiagnostics,
  trace: boolean,
): void {
  if (!trace) return;
  process.stderr.write(
    `[typed-tool-loop] envelope parse failed (role=${role}): raw output (first ${RAW_OUTPUT_LOG_LIMIT} chars):\n${diagnostics.rawText}\n`,
  );
  if (diagnostics.issues) {
    process.stderr.write(`[typed-tool-loop] schema issues: ${diagnostics.issues}\n`);
  }
}

// One place builds the refusal suffix, so both raise sites carry the same
// bounded diagnostics.
function diagnosticSuffix(diagnostics: EnvelopeParseDiagnostics): string {
  const parts: string[] = [];
  if (diagnostics.excerpt) parts.push(`raw output excerpt: ${diagnostics.excerpt}`);
  if (diagnostics.issues) parts.push(`schema issues: ${diagnostics.issues}`);
  return parts.length > 0 ? ` — ${parts.join(" — ")}` : "";
}

// Bug 04 (Refine Sub-agent todo-loop budget pressure, ticket 04): the
// dispatcher mirrors the existing `create_commit` early-exit (lines below)
// with a second `stopWhen` clause that fires when the run of consecutive
// PLANNING STEPS in the current typed-tool-loop exceeds
// `WRITE_TODO_LOOP_LIMIT`. A planning step is one whose tool calls are all
// `write_todo`; a step carrying any other tool call (read, test run, write)
// breaks the run. The role prompt's stricter "≤ 2 in a row" hint is
// enforced at the model; this ceiling is the last-line budget guard.
//
// Ticket `write-todo-loop-consecutive-counting/01`: the bound counts
// consecutive planning STEPS, not the cumulative number of `write_todo`
// calls. A cumulative count — and a call-level run count — killed implement
// dispatches whose Library grounding legitimately plans one item per
// external dependency, sometimes several in a single generation.
//
// THE BOUND IS 8, SIZED BY THE SAME RULE AS THE WALL-CLOCK BUDGETS
// (corridor-2026-10-22/11). The original 4 came from one observation in a
// bug report, and the corridor run of 2026-10-22 measured the legitimate
// ceiling: a review role recording one item per grounded library used FOUR
// consecutive planning steps (corridor log `15-ticket01-t18.log`, steps
// 5-8), one step short of the kill, and an implement dispatch on the same
// ticket was killed at five with a nearly-complete envelope in hand. A
// budget that a legitimate run reaches is a budget that will fire on real
// work; every budget in this program is ≥ 2× the longest legitimate
// observation for its role. 2 × 4 = 8.
export const WRITE_TODO_LOOP_LIMIT = 8;

// The anti-thrash thresholds live in `tool-loop-guards.ts`, beside the
// predicates they bound. They are re-exported here because the tool loop
// is where they are enforced.
export {
  CONSECUTIVE_TOOL_ERROR_LIMIT,
  REPEATED_TOOL_CALL_LIMIT,
  TOOL_STORM_LIMIT,
} from "./tool-loop-guards.ts";

// Backstop on tool-phase steps (the `stepCountIs` stopWhen arm). The
// catch-block budget classifier reads the same constant — float the two
// sites together or classification silently degrades (the ceiling was
// already bumped 20 → 40 once for this reason).
//
// The ceiling is a BACKSTOP, not the limiter. The per-role wall-clock
// budget is the limiter, and the anti-thrash detectors are what
// discriminate a thrashing run from a working one.
//
// At 40 the ceiling bound on LEGITIMATE work. The corridor run of
// 2026-10-22 measured two legitimate implement runs that the ceiling
// stopped while they were making progress: 613 s across 40 steps (FR-1, a
// red-green cycle on a real bug in the role's own implementation) and
// 554 s across 40 steps (FR-2, a diagnosis of its own failing suite). The
// first would have been stopped by the 600 s budget; the second was at
// 554 s of a 900 s budget, so the budget was not the constraint and the
// ceiling was.
//
// 200 steps is the backstop the plan names. On the observed route a
// legitimate step costs 5-30 s, so 200 steps is 15-100 minutes — and the
// per-role budget (900 s for implement) binds long before it. A thrashing
// run that the detectors miss is stopped by the budget, with the
// diagnosis in the refusal, rather than by a step count that says nothing
// about why.
export const STEP_CEILING = 200;

const DIRECTIVE_PROMPT_AFTER_WRITE_TODO_LOOP = [
  "Your planning budget for this refine run is exhausted (consecutive",
  "planning steps exceeded the bound). Do NOT call `write_todo` again.",
  "Skip further planning and proceed directly: write the spec to the",
  "path in the role prompt's `{{SPEC_PATH}}` (the `write` tool is your",
  "terminal action; `write_todo` is an annotation tool, not the work",
  "itself). Then emit the typed envelope.",
  "",
].join(" ");

// Ticket `write-todo-directive-leak/01` (sweep qa-e2e-quick-2026-10-19-rerun,
// bug 04): the refine directive above names refine's terminal action only.
// Non-refine roles that trip the consecutive `write_todo` ceiling (implement
// legitimately plans its Library grounding through `write_todo`) must get a
// role-neutral directive pointing at their own role prompt's terminal
// action — a refine `{{SPEC_PATH}}` instruction inside an implement
// dispatch is a role-conflicting injected message that a well-behaved agent
// must refuse, spending the dispatch on a refusal.
const DIRECTIVE_PROMPT_AFTER_WRITE_TODO_LOOP_ROLE_NEUTRAL = [
  "Your planning budget for this dispatch is exhausted (consecutive",
  "planning steps exceeded the bound). Do NOT call `write_todo` again.",
  "Skip further planning and proceed directly to the terminal action your",
  "role prompt defines. Then emit the typed envelope.",
  "",
].join(" ");

export async function runTypedToolLoop<S extends z.ZodType>(
  options: TypedToolLoopOptions<S>,
): Promise<z.infer<S>> {
  // Cast the local schema binding so the result of the corrective round
  // is typed as the caller's schema output, not as `unknown` from the
  // narrowed `Output.object({ schema })` result type.
  const {
    model,
    tools,
    instructions,
    prompt,
    schema,
    retry = {},
    finalizePrompt = DEFAULT_FINALIZE_PROMPT,
    correctivePrompt,
    role,
    requireToolCall = false,
  } = options;

  // Tool phase — tools-only turns.
  // Diagnose: per-step trace + post-loop summary so we can see exactly
  // where local models (e.g. Ornith-1.5-35B) hit the default
  // `stepCountIs(20)` ceiling before completing the TDD cycle. Gated
  // behind `DSF_TRACE_TOOL_LOOP=1` so test runs stay clean. See
  // .scratch/qa-e2e-2026-10-13/REPORT.md "Implement Agent" section.
  //
  // `stopWhen` is bumped from the AI SDK default of 20 to 40 and adds an
  // early-exit on `create_commit`. The implement role's TDD cycle needs
  // ~10-15 tool turns on small tickets; Ornith-1.5-35B hit 20/20 with
  // zero `apply_patch` calls (planning loop instead of doing), so the
  // safety net is a hard ceiling, not a soft target. Triage/refine/iterate
  // finish naturally well before 40 — the bump is harmless for them.
  //
  // The AI SDK's built-in `hasToolCall("create_commit")` reads
  // `step.toolCalls[]`, which is not populated on our provider (lemonade/
  // orca); the actual tool calls land in `step.content[]`. We walk that
  // shape ourselves so the early-exit fires when the commit lands — the
  // post-loop counter on the right uses the same walk.
  const traceToolLoop = process.env.DSF_TRACE_TOOL_LOOP === "1";
  // The run's cumulative step time, reported by the trace line. The wall
  // clock is the budget that matters on a local model, so the trace has to
  // carry it.
  let cumulativeStepMs = 0;
  // Ticket `corridor-2026-10-22/19`: the `in=` count shows the conversation
  // growing, not what grows it. Keep each step's split so the loop-end line
  // can name the parts a compaction policy would elide.
  const stepSizes: ContextSizes[] = [];
  // Ticket `corridor-2026-10-22/20`: every step re-sends the whole
  // conversation, so a tool result is paid for again on every later step
  // even after the model has acted on it. Compaction keeps the working set
  // verbatim and replaces older results with a marker that says how to get
  // them back. `DSF_CONTEXT_BUDGET_CHARS=0` disables it (the A/B switch).
  const compactionOptions = compactionOptionsFromEnv();
  // How much the current step's prompt had elided, for the trace line.
  let elidedCharsThisStep = 0;
  // Ticket `corridor-2026-10-22/21`: a refused loop names the tool, and the
  // operator needs the call and the error to fix it.
  let toolFailureCount = 0;
  const agent = new ToolLoopAgent({
    model,
    tools,
    instructions,
    maxOutputTokens: getOpenAIOutputLimit(role),
    stopWhen: [
      stepCountIs(STEP_CEILING),
      // The loop ends when the commit LANDS, not when it is attempted.
      //
      // A `create_commit` that threw — a policy denial, a gate refusal —
      // did not do the work. Ending the loop there hands the run straight
      // to the parse phase, where the role produces an envelope claiming a
      // commit that does not exist, and the anti-thrash guards never get
      // to see the run that got there. The role gets to retry instead.
      ({ steps }) => {
        const last = steps[steps.length - 1];
        if (last === undefined) return false;
        return hasLandedToolCall(last, "create_commit");
      },
      ({ steps }) => isWriteTodoLoopExhausted(steps, WRITE_TODO_LOOP_LIMIT),
      // The anti-thrash detectors. A role that is stuck — the same call
      // over and over, or one tool failing step after step — is not going
      // to arrive, and every step it spends is the operator's time. The
      // refusal names the tool, so the diagnosis is in the audit trail
      // rather than inferred from a step count.
      ({ steps }) =>
        repeatedToolCallRun(steps, REPEATED_TOOL_CALL_LIMIT) !== null,
      ({ steps }) => toolStormRun(steps, TOOL_STORM_LIMIT) !== null,
      ({ steps }) =>
        consecutiveToolErrorRun(steps, CONSECUTIVE_TOOL_ERROR_LIMIT) !== null,
      // The wall-clock budget. On a local model the clock is the budget
      // that matters: a step's cost is dominated by the model's own output,
      // and the same work at a different length costs a different amount.
      ({ steps }) => {
        const budget = timeBudgetMsForRole(role);
        return budget !== null && isWallClockBudgetExhausted(steps, budget);
      },
    ],
    prepareStep({ messages }) {
      if (compactionOptions === null) return {};
      const compacted = compactToolResults(messages, compactionOptions);
      elidedCharsThisStep = compacted.elidedChars;
      if (compacted.elidedResults === 0) return {};
      return { messages: compacted.messages };
    },
    onStepEnd({ stepNumber, finishReason, content, text, performance, usage, toolCalls, toolResults }) {
      if (!traceToolLoop) return;
      const toolNames =
        toolCallsOf({ content }).map((c) => c.toolName).join(",") || "(none)";
      const textPreview = (text ?? "").slice(0, 200).replace(/\s+/g, " ");
      // The step's own cost, and the run's cost so far. The wall clock is
      // the budget that matters on a local model: every step re-prefills
      // the whole conversation, and the model's own output dominates the
      // step, so a step count is a poor proxy for cost. The model time and
      // the tool time come from the SDK's own decomposition, so the trace
      // separates a slow model from a wasteful tool loop.
      const stepMs = Math.round(performance?.stepTimeMs ?? 0);
      cumulativeStepMs += stepMs;
      const modelMs = Math.round(performance?.responseTimeMs ?? 0);
      const toolMs = Math.round(
        Object.values(performance?.toolExecutionMs ?? {}).reduce(
          (total, ms) => total + ms,
          0,
        ),
      );
      const inTokens = usage?.inputTokens ?? 0;
      const outTokens = usage?.outputTokens ?? 0;
      const sizes = contextSizesOf({ text, toolCalls, toolResults });
      stepSizes.push(sizes);
      process.stderr.write(
        `[typed-tool-loop] step ${stepNumber} finish=${finishReason ?? "?"} tools=${toolNames} ` +
          `t=${stepMs}ms cum=${cumulativeStepMs}ms model=${modelMs}ms tools=${toolMs}ms ` +
          `in=${inTokens} out=${outTokens} ${formatContextSizes(sizes)} ` +
          `ctx_elided=${elidedCharsThisStep} text="${textPreview}"\n`,
      );
      const failures = toolFailuresOf(content);
      toolFailureCount += failures.length;
      for (const failure of failures) {
        process.stderr.write(`${formatToolFailure(failure)}\n`);
      }
    },
  });
  const loop = await withTransientRetry(
    () => agent.generate({ prompt }),
    retry,
  );

  if (traceToolLoop) {
    const loopStepCount = (loop as { steps?: unknown[] }).steps?.length ?? 0;
    const loopCommitCalls =
      (loop as { steps?: ReadonlyArray<unknown> }).steps
        ?.flatMap((s) => toolCallsOf(s))
        .filter((c) => c.toolName === "create_commit").length ?? 0;
    const totals = sumContextSizes(stepSizes);
    process.stderr.write(
      `[typed-tool-loop] loop ended: steps=${loopStepCount} commit_calls=${loopCommitCalls} ` +
        `tool_errors=${toolFailureCount} ` +
        `${formatContextSizes(totals)}\n`,
    );
  }

  // F3 (typed-tool-loop precondition): when `requireToolCall` is true and
  // the tool phase produced no `role: 'tool'` message, refuse the loop here so
  // the orchestrator's downstream guard is not the only signal. Roles
  // like triage require read_file on the ticket body before they can
  // truthfully fill body_quote; a model that emits text directly has
  // skipped that read and the dispatch should fail with a typed error
  // the orchestrator can route (retry_with_corrective at the verb layer
  // or refusal at the terminal layer).
  //
  // Skipped for known test/cassette providers (`replay`, `stub-*`) so the
  // test suite's hand-authored envelopes — which never need a real tool
  // round-trip — keep passing without each fixture emitting a fake tool
  // call. Production providers (`openai`, `anthropic`) are always checked.
  if (
    requireToolCall &&
    !hasToolCall(loop.responseMessages) &&
    !isTestProvider(getModelProvider(model))
  ) {
    throw new NoToolCallError(
      "the tool phase produced no tool calls; roles with `requireToolCall: true` " +
        "(triage, research, refine, implement, review, verify) must invoke at " +
        "least one tool before emitting an envelope. A role that produced no " +
        "tool call at all planned and stopped.",
      role ?? "unspecified",
    );
  }

  // Parse phase — schema-only turn. Tools are absent, so `response_format` is
  // the only structured field on the wire.
  //
  // Bug 04: if the tool phase short-circuited because of the write_todo-loop
  // clause, append the spec-writing directive to the default finalize
  // prompt. The clause fires once `WRITE_TODO_LOOP_LIMIT+1` consecutive
  // planning steps have completed; without the directive the model would emit
  // an empty envelope because no `write` tool call has actually fired
  // yet. The directive tells the model what the envelope must claim.
  const loopSteps = (loop as { steps?: ReadonlyArray<unknown> }).steps ?? [];

  // The anti-thrash guards and the wall-clock budget fail FAST. A role that
  // is stuck is not going to arrive, and letting it reach the parse phase
  // only buys a fabricated envelope on top of the time it already spent.
  //
  // The one exception: a dispatch that already landed its commit has done
  // the work, and the guards must not discard it. So the refusal fires only
  // when no commit was made.
  //
  // The count is of commits that LANDED, not of attempts: a `create_commit`
  // that threw — a policy denial, a gate refusal — did not do the work, and
  // a guard must not treat it as finished.
  const landedCommits = landedToolCallCount(loopSteps, "create_commit");
  const guardRefusal = buildGuardRefusal(loopSteps, role, landedCommits);
  if (guardRefusal !== null) {
    throw guardRefusal;
  }

  const promptForParsePhase = parsePhasePromptAfterWriteTodoLoop({
    exhausted: isWriteTodoLoopExhausted(loopSteps, WRITE_TODO_LOOP_LIMIT),
    role,
    defaultPrompt: finalizePrompt,
  });
  const conclude = (extra?: string) =>
    generateText({
      model,
      system: instructions,
      messages: [
        ...loop.responseMessages,
        { role: "user", content: extra ?? promptForParsePhase },
      ],
      output: Output.object({ schema }),
      maxOutputTokens: getOpenAIOutputLimit(role),
    });

  try {
    const result = await withTransientRetry(() => conclude(), retry);
    return result.output as z.infer<S>;
  } catch (err) {
    const stepCount = loopSteps.length;
    const commitCalls = loopSteps
      .flatMap((s) => toolCallsOf(s))
      .filter((c) => c.toolName === "create_commit")
      .length;
    const roleForError = role ?? "unspecified";
    const writeTodoExhausted = isWriteTodoLoopExhausted(
      loopSteps,
      WRITE_TODO_LOOP_LIMIT,
    );
    // Bug 05: distinguish step-budget exhaustion from schema parse failure.
    // If the loop exhausted its step budget (stopWhen fired at
    // stepCountIs(STEP_CEILING)), surface a distinct error so the dispatch
    // refusal names the budget rather than reporting "No object generated:
    // response did not match schema".
    //
    // Ticket 01 (qa-e2e-quick-2026-10-19): both budget paths and the
    // un-repairable parse path throw a typed `DispatchError` instead of a
    // plain `Error`/raw AI-SDK text, so the verb refusal names the code.
    // Step-ceiling classification fires BEFORE the corrective round (a
    // corrective prompt cannot summon a commit that never happened) but
    // ONLY on a schema rejection — a transient/parse-transport failure at
    // the step ceiling is a different remedy (network vs budget pacing),
    // so it keeps the raw propagation contract below.
    if (
      !writeTodoExhausted &&
      stepCount >= STEP_CEILING &&
      commitCalls === 0 &&
      NoObjectGeneratedError.isInstance(err)
    ) {
      // The parse phase still produced no envelope — surface the raw output
      // on this path too (the budget code stays; the diagnostics are added).
      const diagnostics = envelopeParseDiagnostics(err);
      logEnvelopeParseFailure(roleForError, diagnostics, traceToolLoop);
      throw budgetDispatchError(
        role,
        "step_ceiling",
        stepCount,
        commitCalls,
        diagnosticSuffix(diagnostics),
      );
    }
    // Corrective round: only fires on a parse/schema rejection from the parse
    // phase. Transient failures are already handled by `withTransientRetry`
    // (TIMEOUT / RATE_LIMITED); non-NoObjectGeneratedError non-transient
    // failures (network, provider 5xx) propagate so the dispatch can map
    // them to a typed DispatchError.
    if (correctivePrompt === undefined) {
      if (NoObjectGeneratedError.isInstance(err)) {
        const diagnostics = envelopeParseDiagnostics(err);
        logEnvelopeParseFailure(roleForError, diagnostics, traceToolLoop);
        throw new DispatchError(
          "ENVELOPE_PARSE_FAILED",
          roleForError,
          `envelope parse failed with no corrective round: ${
            err instanceof Error ? err.message : String(err)
          }${diagnosticSuffix(diagnostics)}`,
          { corrective_rounds: 0 },
        );
      }
      throw err;
    }
    if (!NoObjectGeneratedError.isInstance(err)) throw err;
    // The first attempt's raw output is the one closest to the original
    // failure — log it before the corrective round replaces it.
    const firstAttempt = envelopeParseDiagnostics(err);
    logEnvelopeParseFailure(roleForError, firstAttempt, traceToolLoop);
    let corrected;
    try {
      corrected = await withTransientRetry(
        () => conclude(correctivePrompt),
        retry,
      );
    } catch (correctiveErr) {
      // The corrective round only re-runs the parse phase; a failure that is
      // NOT a schema rejection (transient, network) propagates raw under the
      // existing contract.
      if (!NoObjectGeneratedError.isInstance(correctiveErr)) throw correctiveErr;
      if (writeTodoExhausted) {
        // Tool-phase short-circuit fired on write_todo exhaustion and even the
        // corrective round could not produce a parseable envelope: classify as
        // the budget error with the write_todo_loop trigger (operational
        // remedy differs from the step ceiling: pacing the todo list vs
        // the commit pace). The raw output rides along so the operator can
        // see what the model produced.
        const diagnostics = envelopeParseDiagnostics(correctiveErr);
        logEnvelopeParseFailure(roleForError, diagnostics, traceToolLoop);
        throw budgetDispatchError(
          role,
          "write_todo_loop",
          stepCount,
          commitCalls,
          diagnosticSuffix(diagnostics),
        );
      }
      const causeMessage =
        correctiveErr instanceof Error
          ? correctiveErr.message
          : String(correctiveErr);
      const diagnostics = envelopeParseDiagnostics(correctiveErr);
      logEnvelopeParseFailure(roleForError, diagnostics, traceToolLoop);
      throw new DispatchError(
        "ENVELOPE_PARSE_FAILED",
        roleForError,
        `envelope parse failed after 1 corrective round: ${causeMessage}${diagnosticSuffix(diagnostics)}`,
        { corrective_rounds: 1 },
      );
    }
    return corrected.output as z.infer<S>;
  }
}

// Shared raiser for both TOOL_LOOP_BUDGET_EXHAUSTED triggers: code, role, and
// the `{ trigger, steps, commit_calls }` telemetry clump are identical; only
// the prose differs. The write_todo wording reflects the predicate —
// `isWriteTodoLoopExhausted` requires count > WRITE_TODO_LOOP_LIMIT — so the
// loop had already burned limit+1 planning calls when it fired.
function budgetDispatchError(
  role: string | undefined,
  trigger: "step_ceiling" | "write_todo_loop",
  stepCount: number,
  commitCalls: number,
  diagnosticsSuffix = "",
): DispatchError {
  const reason =
    trigger === "step_ceiling"
      ? `tool-loop budget exhausted at ${stepCount} steps; no implement envelope produced (steps=${stepCount} commit_calls=${commitCalls})`
      : `tool-loop write_todo budget exhausted (more than ${WRITE_TODO_LOOP_LIMIT} consecutive planning steps); no implement envelope produced (steps=${stepCount} commit_calls=${commitCalls})`;
  return new DispatchError(
    "TOOL_LOOP_BUDGET_EXHAUSTED",
    role ?? "unspecified",
    `${reason}${diagnosticsSuffix}`,
    { trigger, steps: stepCount, commit_calls: commitCalls },
  );
}

/**
 * The refusal for a tripped anti-thrash guard or an exhausted wall-clock
 * budget.
 *
 * The diagnosis itself is built in `tool-loop-guards.ts`, where it is a
 * pure function over the steps and can be unit-tested branch by branch.
 * This is the wrapper that turns that verdict into the engine's typed
 * refusal.
 */
function buildGuardRefusal(
  steps: ReadonlyArray<unknown>,
  role: string | undefined,
  landedCommits: number,
): DispatchError | null {
  const refusal = guardRefusalFor(steps, role, landedCommits);
  if (refusal === null) return null;
  return new DispatchError(
    "TOOL_LOOP_BUDGET_EXHAUSTED",
    role ?? "unspecified",
    refusal.message,
    refusal.telemetry,
  );
}

function hasToolCall(messages: readonly ModelMessage[]): boolean {
  for (const message of messages) {
    if (message.role === "tool") return true;
  }
  return false;
}

// Test/cassette model providers bypass the F3 tool-call precondition.
// Production routes (`openai`, `anthropic`, and any future real provider)
// always enforce it; only fixtures authored for tests/replay skip the check.
// A model whose `provider` starts with `stub-` or equals `replay` is treated
// as a fixture.
function getModelProvider(model: LanguageModel): string | undefined {
  // `LanguageModel` is a union of `GlobalProviderModelId | LanguageModelV4 |
  // LanguageModelV3 | LanguageModelV2` (AI SDK 7). The provider ID is
  // `undefined` when the caller used a bare model-id string (the
  // `GlobalProviderModelId` arm); it is a string for the typed model
  // objects. Narrow with a typeof guard so the union compiles cleanly.
  if (typeof model === "string") return undefined;
  const candidate = (model as { provider?: unknown }).provider;
  return typeof candidate === "string" ? candidate : undefined;
}

function isTestProvider(provider: string | undefined): boolean {
  if (provider === undefined) return false;
  return provider === "replay" || provider.startsWith("stub-");
}

// Extracts the tool calls from a step result, walking both possible shapes.
// The AI SDK's `StepResult` exposes `content[]` (a list of `ContentPart`s,
// where tool calls are `{type: 'tool-call', toolName, ...}`) and — on some
// surfaces — a derived `toolCalls[]`. Our provider (lemonade/orca) only
// populates `content[]`. Prefer `toolCalls[]` when present (it is the
// canonical index) and fall back to scanning `content[]` for tool-call
// parts so the early-exit and the post-loop counter see every commit call.
function toolCallsOf(
  step: unknown,
): ReadonlyArray<{ toolName: string }> {
  if (typeof step !== "object" || step === null) return [];
  const s = step as {
    toolCalls?: ReadonlyArray<{ toolName?: unknown }>;
    content?: ReadonlyArray<unknown>;
  };
  if (s.toolCalls !== undefined && s.toolCalls.length > 0) {
    const out: { toolName: string }[] = [];
    for (const c of s.toolCalls) {
      if (typeof c.toolName === "string") out.push({ toolName: c.toolName });
    }
    return out;
  }
  if (s.content !== undefined) {
    const out: { toolName: string }[] = [];
    for (const part of s.content) {
      if (typeof part !== "object" || part === null) continue;
      const p = part as { type?: unknown; toolName?: unknown };
      if (p.type === "tool-call" && typeof p.toolName === "string") {
        out.push({ toolName: p.toolName });
      }
    }
    return out;
  }
  return [];
}

// Bug 04 (Refine Sub-agent todo-loop budget pressure): returns true when
// the run of consecutive PLANNING STEPS (steps whose tool calls are all
// `write_todo`) across all completed
// steps in the current typed-tool-loop exceeds `limit`. Mirrors the
// `toolCallsOf` walk so the bound sees every write_todo call regardless
// of which surface (`toolCalls[]` vs `content[]`) the AI SDK populates
// on the active provider.
//
// Exported so the regression pin (`tests/engine/langgraph/typed-tool-loop.test.ts`)
// can exercise the predicate against fixture step traces without
// driving an actual `ToolLoopAgent` through multiple tool rounds. The
// production wiring (the `stopWhen` clause added above) uses the same
// function in-place; tests pin only the predicate contract.
export function isWriteTodoLoopExhausted(
  steps: ReadonlyArray<unknown>,
  limit: number = WRITE_TODO_LOOP_LIMIT,
): boolean {
  // Count consecutive PLANNING STEPS: a step whose tool calls are all
  // `write_todo` is one planning round; a step that carries any other tool
  // call (a read, a test run, a write) breaks the run. The unit is the step,
  // not the call: one generation can carry several parallel `write_todo`
  // calls (the Implement agent records one grounding item per external
  // dependency), and a call-level count killed legitimate grounding with
  // TOOL_LOOP_BUDGET_EXHAUSTED.
  // (Ticket `write-todo-loop-consecutive-counting/01`, sweep
  // qa-e2e-quick-2026-10-19-rerun.)
  let run = 0;
  for (const step of steps) {
    const calls = toolCallsOf(step);
    const isPlanningStep =
      calls.length > 0 && calls.every((call) => call.toolName === "write_todo");
    if (isPlanningStep) {
      run += 1;
      if (run > limit) return true;
    } else {
      run = 0;
    }
  }
  return false;
}

// Bug 04: choose the user instruction that the parse phase sends to the model.
// When the write_todo-loop clause fired, append a directive to the
// default finalize prompt telling the model to skip further planning
// and write the spec directly. The parse phase carries no tools — the
// directive is informational and tells the model what the envelope
// must claim so the orchestrator's downstream `specMetadataMatches`
// check accepts the dispatch.
//
// Exported for the same reason as `isWriteTodoLoopExhausted` (covered
// by the regression pin against fixture input). The production wiring
// at the top of `runTypedToolLoop` uses the same function in-place.
export function parsePhasePromptAfterWriteTodoLoop(opts: {
  exhausted: boolean;
  defaultPrompt: string;
  /** Role serving this tool loop. Only refine gets the spec-write
   *  directive; every other role gets the role-neutral wording
   *  (write-todo-directive-leak/01). */
  role?: string;
}): string {
  if (!opts.exhausted) return opts.defaultPrompt;
  // Append after the default to preserve the schema-bound finalize
  // instruction. The model reads the directive as a "do this and
  // then return the envelope" instruction; the default finalize
  // instruction remains in place so the schema contract is unchanged.
  const directive =
    opts.role === "refine"
      ? DIRECTIVE_PROMPT_AFTER_WRITE_TODO_LOOP
      : DIRECTIVE_PROMPT_AFTER_WRITE_TODO_LOOP_ROLE_NEUTRAL;
  return `${opts.defaultPrompt}\n\n${directive}`;
}
