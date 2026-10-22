// The tool loop's own guards: the anti-thrash detectors, the wall-clock
// budget, and the refusal they produce.
//
// Every predicate here is a pure function over the tool phase's steps
// array, in the shape of `isWriteTodoLoopExhausted` in
// `typed-tool-loop.ts`. That is deliberate: a guard that can only be
// exercised against a live model is a guard that is never exercised.
//
// The failure modes these exist for were all measured, not imagined
// (2026-10-21, the harness A/B against the todo-app's FR-3 ticket):
//
//   - forty consecutive `write_file` steps, rewriting a script the role
//     could not run (DSF's own harness, one run);
//   - twenty-eight consecutive `shell` steps, the last of them `echo hi`
//     repeated verbatim (opencode carrying DSF's protocol, one run);
//   - five consecutive `write_file` steps, then a fabricated commit SHA.
//
// The first two are the same pathology: the role is stuck. The guard's job
// is to stop it early and say why, not to let it burn twenty minutes of
// the operator's budget to arrive at the same refusal.
//
// A note on what these guards are NOT. DSF's correctness guards already
// catch the outcome: the T11 newness guard refused the fabricated SHA,
// and the "no commit was produced" guard refused the null one. Every
// failure in the A/B was refused correctly. What the guards did not do was
// fail FAST. These predicates make the failures cheap, not fewer.
//
// A note on the STEP SHAPE, because it is the thing that makes a guard
// work or not. The AI SDK's step content carries a tool's failure as a
// part of type `tool-error` (with the error on the part), NOT as a
// `tool-result` whose output says `error-text`. The `tool-result` shape
// with an error output belongs to provider-executed tools and to the
// ModelMessage the loop hands back. DSF's tools are all client-executed,
// so a detector that reads only `tool-result` sees no failures at all.
// The `tool-result` branch is kept for provider-executed tools and is
// documented as such.

/** A tool call observed in a step, with the arguments it was given. */
export interface ObservedToolCall {
  readonly toolName: string;
  /** The arguments, as the model supplied them. */
  readonly input: unknown;
}

/** A tool result observed in a step. */
export interface ObservedToolResult {
  readonly toolName: string;
  /**
   * True when the tool failed: an errored call, or a denied execution.
   */
  readonly isError: boolean;
}

/**
 * The anti-thrash thresholds.
 *
 * Measured against the failures these exist for (2026-10-21, the harness
 * A/B): forty consecutive `write_file` steps in DSF's own harness, and
 * twenty-eight consecutive `shell` steps in opencode carrying DSF's
 * protocol.
 *
 * The exact-call threshold is tight — three calls with identical arguments
 * produce identical results, so a fourth is a role not reading its own
 * output. The storm threshold is loose on purpose: eight calls to one tool
 * with nothing in between is not a procedure, and a role rewriting the same
 * script with slightly different content defeats the exact-call detector.
 */
export const REPEATED_TOOL_CALL_LIMIT = 3;
export const TOOL_STORM_LIMIT = 8;
export const CONSECUTIVE_TOOL_ERROR_LIMIT = 3;

/**
 * The tools the tool loop already governs with a dedicated budget.
 *
 * `write_todo` has `WRITE_TODO_LOOP_LIMIT` and a RECOVERABLE path: when it
 * trips, the tool phase ends and the parse phase runs with a directive
 * telling the role to write the spec directly. A hard refusal here would
 * preempt that recovery, so these detectors leave `write_todo` alone.
 */
const GUARDED_ELSEWHERE = new Set<string>(["write_todo"]);

/**
 * The tools whose repeated identical call is a plausible deliberate
 * re-check rather than a thrash.
 *
 * `git_status` was added to DSF's surface precisely because the role asks
 * for the tree's state again and again; three identical calls to it are a
 * role checking, not a role stuck. `list_files` and `list_artifacts` are
 * the same shape.
 */
const REPEATABLE_CHECK_TOOLS = new Set<string>([
  "git_status",
  "list_files",
  "list_artifacts",
]);

/**
 * The tools that change something or run something.
 *
 * The storm detector counts one tool called over and over, and the error
 * detector counts consecutive tool failures. Neither may fire on the tools
 * a role legitimately calls many times, or fails on, in a row.
 *
 * A repo scan is eight `read_file` calls and is not a thrash; eight
 * `write_file` calls is. A sweep that probes paths finds directories and
 * missing files, and three consecutive unreadable paths is normal survey
 * work, not a role stuck on a tool it cannot use.
 *
 * So both detectors apply to the ACTION tools and to nothing else.
 */
const ACTION_TOOLS = new Set<string>([
  "write_file",
  "edit_file",
  "apply_patch",
  "run_command",
  "run_tests",
  "run_typecheck",
  "create_commit",
  "append_audit",
]);

function stepRecord(step: unknown): { content?: unknown } | null {
  if (step === null || typeof step !== "object") return null;
  return step as { content?: unknown };
}

/**
 * The tool calls in one step, with their arguments.
 *
 * The walk mirrors the `toolCallsOf` helper in `typed-tool-loop.ts`: the
 * provider populates `content[]` and, on some surfaces, `toolCalls[]`. Both
 * are read, and the SDK's own `ToolCall` type carries the input.
 */
export function observedToolCallsOf(step: unknown): ObservedToolCall[] {
  const out: ObservedToolCall[] = [];
  const record = stepRecord(step);
  if (record === null) return out;
  const fromContent = Array.isArray(record.content) ? record.content : [];
  for (const part of fromContent) {
    const p = part as { type?: string; toolName?: unknown; input?: unknown };
    if (p.type === "tool-call" && typeof p.toolName === "string") {
      out.push({ toolName: p.toolName, input: p.input });
    }
  }
  if (out.length === 0 && Array.isArray((record as { toolCalls?: unknown }).toolCalls)) {
    for (const call of (record as { toolCalls?: unknown[] }).toolCalls!) {
      const c = call as { toolName?: unknown; input?: unknown };
      if (typeof c.toolName === "string") {
        out.push({ toolName: c.toolName, input: c.input });
      }
    }
  }
  return out;
}

/**
 * The tool results in one step, each marked with whether it failed.
 *
 * A client-executed tool that throws produces a part of type `tool-error`.
 * A tool whose execution was denied produces `tool-output-denied`. Both
 * are failures, and both reset a repetition run.
 *
 * The `tool-result` branch is the provider-executed shape: there the
 * failure is in the output's own type. DSF's tools are all client-executed,
 * so that branch is the exception rather than the rule — but it is the
 * shape the SDK uses for a provider-executed tool, so it is read too.
 */
export function observedToolResultsOf(step: unknown): ObservedToolResult[] {
  const out: ObservedToolResult[] = [];
  const record = stepRecord(step);
  if (record === null) return out;
  const parts = Array.isArray(record.content) ? record.content : [];
  for (const part of parts) {
    const p = part as {
      type?: string;
      toolName?: unknown;
      output?: { type?: string };
    };
    if (typeof p.toolName !== "string") continue;
    if (p.type === "tool-error" || p.type === "tool-output-denied") {
      out.push({ toolName: p.toolName, isError: true });
      continue;
    }
    if (p.type === "tool-result") {
      const outputType = p.output?.type;
      out.push({
        toolName: p.toolName,
        isError: outputType === "error-text" || outputType === "error-json",
      });
    }
  }
  return out;
}

/**
 * A stable fingerprint for a tool call's arguments.
 *
 * Object keys are sorted, so two calls with the same arguments in a
 * different order fingerprint the same. The result is a string, not a hash:
 * a hash would make the refusal unable to name the call it is refusing.
 */
export function fingerprintOf(input: unknown): string {
  return stableStringify(input);
}

function stableStringify(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(
    ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0),
  );
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`)
    .join(",")}}`;
}

/**
 * The run's tool-phase duration, in milliseconds.
 *
 * The sum of the steps' `performance.stepTimeMs`, which the SDK computes
 * across the model call AND the tool executions. A run that thrashes on a
 * slow command is as expensive as one that thrashes on a slow model, and
 * only the total says so.
 */
export function elapsedStepMs(steps: ReadonlyArray<unknown>): number {
  let total = 0;
  for (const step of steps) {
    const record = stepRecord(step);
    if (record === null) continue;
    const performance = (record as { performance?: { stepTimeMs?: number } })
      .performance;
    if (typeof performance?.stepTimeMs === "number") {
      total += performance.stepTimeMs;
    }
  }
  return total;
}

/** True when the run has spent its wall-clock budget. */
export function isWallClockBudgetExhausted(
  steps: ReadonlyArray<unknown>,
  budgetMs: number,
): boolean {
  if (budgetMs <= 0) return false;
  return elapsedStepMs(steps) >= budgetMs;
}

/** The same tool called with the same arguments, repeatedly. */
export interface RepeatedToolCall {
  readonly toolName: string;
  /** The arguments, rendered. */
  readonly fingerprint: string;
  /** How many times in a row. */
  readonly count: number;
}

/**
 * The same tool called with the same arguments, `limit` times in a row.
 *
 * Two calls with identical arguments produce identical results, so a third
 * is a role that is not reading its own output. The A/B's `echo hi` storm
 * was thirty-six of them.
 *
 * A step that calls SEVERAL tools is not a repetition: the role is doing
 * something else in the same round, and a parallel step breaks the run.
 */
export function repeatedToolCallRun(
  steps: ReadonlyArray<unknown>,
  limit: number,
): RepeatedToolCall | null {
  if (limit <= 1) return null;
  let current: RepeatedToolCall | null = null;
  for (const step of steps) {
    const calls = observedToolCallsOf(step);
    if (calls.length === 0) {
      current = null;
      continue;
    }
    if (calls.length !== 1) {
      current = null;
      continue;
    }
    const call = calls[0]!;
    if (
      GUARDED_ELSEWHERE.has(call.toolName) ||
      REPEATABLE_CHECK_TOOLS.has(call.toolName)
    ) {
      current = null;
      continue;
    }
    const fingerprint = fingerprintOf(call.input);
    if (
      current !== null &&
      current.toolName === call.toolName &&
      current.fingerprint === fingerprint
    ) {
      current = { toolName: call.toolName, fingerprint, count: current.count + 1 };
    } else {
      current = {
        toolName: call.toolName,
        fingerprint,
        count: 1,
      };
    }
    if (current.count >= limit) return current;
  }
  return null;
}

/** The same tool called over and over, with any arguments. */
export interface ToolStorm {
  readonly toolName: string;
  /** How many times in a row. */
  readonly count: number;
}

/**
 * One tool called `limit` times in a row, whatever the arguments.
 *
 * The complementary detector to `repeatedToolCallRun`: a role rewriting the
 * same script with slightly different content is a storm too, and the
 * arguments differ so the fingerprint detector misses it. Eight calls to one
 * tool with nothing in between is not a procedure — a procedure interleaves.
 *
 * The count is CALLS, not steps. A step can carry several tool calls, and a
 * model that emits eight `write_file` calls in one response is as stuck as
 * one that emits eight steps of `write_file`.
 *
 * The detector applies only to the tools that change or run something (see
 * `ACTION_TOOLS`). A repo scan is eight `read_file` calls and is not a
 * thrash; eight `write_file` calls is.
 */
export function toolStormRun(
  steps: ReadonlyArray<unknown>,
  limit: number,
): ToolStorm | null {
  if (limit <= 1) return null;
  let current: ToolStorm | null = null;
  for (const step of steps) {
    const calls = observedToolCallsOf(step);
    if (calls.length === 0) {
      current = null;
      continue;
    }
    const names = new Set(calls.map((c) => c.toolName));
    if (names.size !== 1) {
      current = null;
      continue;
    }
    const toolName = calls[0]!.toolName;
    if (GUARDED_ELSEWHERE.has(toolName) || !ACTION_TOOLS.has(toolName)) {
      current = null;
      continue;
    }
    if (current !== null && current.toolName === toolName) {
      current = { toolName, count: current.count + calls.length };
    } else {
      current = { toolName, count: calls.length };
    }
    if (current.count >= limit) return current;
  }
  return null;
}

/** A run of consecutive steps whose tool result was an error. */
export interface ToolErrorRun {
  /** The first tool that failed in the run. */
  readonly toolName: string;
  /** How many consecutive steps ended in a tool error. */
  readonly count: number;
}

/**
 * `limit` consecutive steps in which an ACTION tool failed.
 *
 * The run counts consecutive ERROR STEPS. The tool name is carried for the
 * refusal's message, not for the run's identity: a role alternating two
 * failing tools is just as stuck as one hammering a single tool, and
 * keying the run on the tool name would let it through.
 *
 * A failed READ does not count. A role that probes paths finds
 * directories and missing files, and a survey that hits three unreadable
 * paths in a row is doing its job. A read that fails is also not
 * something the role can fix by trying harder — the path either is or is
 * not readable — so a refusal would name a cause the role cannot act on. A
 * failed WRITE or COMMAND is: the role is calling a tool that cannot work
 * for it, and that is worth stopping for.
 */
export function consecutiveToolErrorRun(
  steps: ReadonlyArray<unknown>,
  limit: number,
): ToolErrorRun | null {
  if (limit <= 1) return null;
  let current: ToolErrorRun | null = null;
  for (const step of steps) {
    const results = observedToolResultsOf(step);
    if (results.length === 0) {
      current = null;
      continue;
    }
    const failed = results.find(
      (r) => r.isError && ACTION_TOOLS.has(r.toolName),
    );
    if (failed === undefined) {
      current = null;
      continue;
    }
    if (current !== null) {
      current = { toolName: current.toolName, count: current.count + 1 };
    } else {
      current = { toolName: failed.toolName, count: 1 };
    }
    if (current.count >= limit) return current;
  }
  return null;
}

/**
 * Whether a call to `toolName` in this step LANDED.
 *
 * A call that threw — a policy denial, a gate refusal, a filesystem error —
 * did not land. The SDK records that as a `tool-error` part carrying the
 * same `toolCallId` as the call, so a call landed iff there is a
 * `tool-result` part with that id and no error.
 */
export function hasLandedToolCall(step: unknown, toolName: string): boolean {
  const record = stepRecord(step);
  if (record === null) return false;
  const parts = Array.isArray(record.content) ? record.content : [];
  const called = new Set<string>();
  const landed = new Set<string>();
  const failed = new Set<string>();
  for (const part of parts) {
    const p = part as {
      type?: string;
      toolName?: unknown;
      toolCallId?: unknown;
      output?: { type?: string };
    };
    if (typeof p.toolCallId !== "string" || p.toolName !== toolName) continue;
    if (p.type === "tool-call") {
      called.add(p.toolCallId);
    } else if (p.type === "tool-result") {
      const outputType = p.output?.type;
      if (outputType === "error-text" || outputType === "error-json") {
        failed.add(p.toolCallId);
      } else {
        landed.add(p.toolCallId);
      }
    } else if (p.type === "tool-error" || p.type === "tool-output-denied") {
      failed.add(p.toolCallId);
    }
  }
  for (const id of landed) {
    if (called.has(id) && !failed.has(id)) return true;
  }
  return false;
}

/**
 * How many of the calls to `toolName` LANDED.
 *
 * A call that threw — a policy denial, a gate refusal, a filesystem error —
 * did not land, and a guard must not treat a failed attempt as finished
 * work. So the count is over successful results, not over attempts.
 */
export function landedToolCallCount(
  steps: ReadonlyArray<unknown>,
  toolName: string,
): number {
  let count = 0;
  for (const step of steps) {
    if (hasLandedToolCall(step, toolName)) count += 1;
  }
  return count;
}

/**
 * The wall-clock budget per role, in milliseconds.
 *
 * Sized from the measured runs (2026-10-20 and 2026-10-21), not guessed:
 *
 *   - implement: 248 s / 18 steps (FR-1, landed), 360 s / 24 steps (FR-2,
 *     landed), 554 s / 40 steps (FR-2, progressing when the ceiling
 *     stopped it), 613 s / 40 steps (FR-1, progressing when the budget
 *     stopped it), 854 s / 75 steps (FR-3, landed, a full implementation
 *     from a fresh tree), 991-1,315 s for a run that thrashed;
 *   - review: 155 s / 10 steps (FR-1, landed), 357 s / 14 steps (FR-2,
 *     progressing when the budget stopped it);
 *   - verify: 186 s / 27 steps (FR-1, landed), 676 s / 40 steps (a 2026-10-20
 *     run whose legitimacy is not established);
 *   - triage: 16 s / 7 steps, 49 s / 8 steps;
 *   - refine: 489 s / 8 steps (the whole-feature refine);
 *   - research: not measured separately, set to the implement budget.
 *
 * The sizing rule is one rule: **a budget must never fire on a legitimate
 * run.** A false refusal on real work is far more expensive than a slow
 * failure, so every budget sits at roughly twice the longest legitimate
 * observation for its role.
 *
 * The rule is sized against a legitimate run of a FULL ticket, not one
 * measurement of one ticket. A legitimate run's cost scales with the
 * ticket: the FR-3 measurement (283-314 s, 24 steps) was a smaller ticket
 * than FR-1 (seven acceptance criteria), and FR-1's legitimate run reached
 * 613 s across 40 steps while debugging a real bug in its own
 * implementation. A budget of 600 s stopped it.
 *
 * Every budget is TWICE the longest legitimate observation for its role:
 *
 *   - implement 1800 s (longest legitimate 854 s)
 *   - refine 1200 s (longest legitimate 489 s)
 *   - research 1200 s (not measured separately; it is the whole-ticket
 *     survey)
 *   - review 900 s (longest legitimate 357 s)
 *   - verify 1400 s (longest legitimate 186 s; a 676 s 2026-10-20 run exists
 *     and there is no measurement that says whether it was legitimate, so it
 *     is counted at its full value)
 *   - triage 300 s (longest legitimate 49 s)
 *   - ci 300 s (2 s observed)
 *
 * **The budget is a backstop, not the thrash bound.** A thrashing run is
 * inside the implement budget (the measured thrash range is 991-1,315 s and
 * the budget is 1,800 s), so the budget does not stop a thrash — the
 * anti-thrash detectors do, at step 3 to step 8, with a diagnosis. The
 * budget's whole job is to be too generous to fire on legitimate work.
 *
 * The review budget is above a legitimate 14-step run on a five-file diff
 * (357 s) — at 300 s it stopped a review that was one step from its
 * verdict.
 *
 * **The margin is thin because the sample is three tickets.** The corridor
 * runs of 2026-10-22 are the first that measured legitimate runs of a full
 * ticket, and they measured four. A fourth ticket with a bigger diff would
 * move these numbers again, and the rule — twice the longest legitimate
 * observation — is the thing that survives the move.
 *
 * The budget is a backstop, not the limiter: the anti-thrash detectors stop
 * the storms, and this catches what they miss.
 *
 * There is no `merge` entry: the merge role runs no tool loop, so a merge
 * budget could never fire.
 */
export const ROLE_TIME_BUDGET_MS: Readonly<Record<string, number>> = {
  triage: 300_000,
  research: 1_200_000,
  refine: 1_200_000,
  implement: 1_800_000,
  review: 900_000,
  verify: 1_400_000,
  ci: 300_000,
};

/**
 * The wall-clock budget for a role, in milliseconds.
 *
 * `DSF_TOOL_LOOP_BUDGET_MS_<ROLE>` overrides the table, so an operator
 * can give a role more or less time without a code change. A budget of
 * zero disables the guard.
 *
 * The override must be a plain decimal number of milliseconds. A value like
 * `1e9`, `600_000` or `600000ms` is rejected and the role's table default
 * applies, because a silently-wrong budget is worse than no override at
 * all: `parseInt("1e9")` is 1, which is a one-millisecond budget, and
 * `Number("0x10")` is 16, which nobody meant.
 */
export function timeBudgetMsForRole(
  role: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): number | null {
  if (role === undefined || role.length === 0) return null;
  const override = env[`DSF_TOOL_LOOP_BUDGET_MS_${role.toUpperCase()}`];
  if (override !== undefined) {
    const trimmed = override.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isSafeInteger(parsed)) return parsed;
    }
  }
  const budget = ROLE_TIME_BUDGET_MS[role];
  return budget ?? null;
}

/** A guard's verdict: what tripped, and what to tell the operator. */
export interface GuardRefusal {
  readonly trigger:
    | "repeated_tool_call"
    | "tool_storm"
    | "consecutive_tool_errors"
    | "wall_clock";
  /** The operator-facing diagnosis. */
  readonly message: string;
  /** The telemetry attached to the refusal. */
  readonly telemetry: Readonly<Record<string, unknown>>;
}

/**
 * The refusal for a tripped anti-thrash guard or an exhausted wall-clock
 * budget.
 *
 * Every one of these says what happened, in terms the operator can act on:
 * which tool, how many times, and — for the budget — how long the run had
 * been going and what it was allowed. A refusal that says "budget
 * exhausted" and nothing else costs the reader the whole dispatch's log to
 * diagnose.
 *
 * A dispatch that already LANDED its commit is exempt: the work is done,
 * and a guard must not discard it.
 */
export function guardRefusalFor(
  steps: ReadonlyArray<unknown>,
  role: string | undefined,
  landedCommits: number,
): GuardRefusal | null {
  if (landedCommits > 0) return null;
  const roleName = role ?? "unspecified";

  // The ORDER matters, and it is not the order the detectors were named
  // in. A tool that keeps failing makes the model retry it with the same
  // arguments, so the repeated-call detector fires on the SYMPTOM of the
  // error detector. "the tool failed three times" is the actionable
  // diagnosis; "you called the same tool three times" is the symptom of
  // it. So the error guard is checked first.
  const errors = consecutiveToolErrorRun(steps, CONSECUTIVE_TOOL_ERROR_LIMIT);
  if (errors !== null) {
    return {
      trigger: "consecutive_tool_errors",
      message:
        `tool-loop stopped: a tool failed in ${errors.count} consecutive steps ` +
        `(the first was \`${errors.toolName}\`). The role is calling a tool that cannot work for ` +
        "it. Re-run the dispatch; if it repeats, the tool's contract or the prompt's guidance needs " +
        "the change.",
      telemetry: {
        trigger: "consecutive_tool_errors",
        tool: errors.toolName,
        count: errors.count,
        commit_calls: landedCommits,
      },
    };
  }

  const repeated = repeatedToolCallRun(steps, REPEATED_TOOL_CALL_LIMIT);
  if (repeated !== null) {
    return {
      trigger: "repeated_tool_call",
      message:
        `tool-loop stopped: the role called \`${repeated.toolName}\` ${repeated.count} times in a row ` +
        `with identical arguments (${truncateFingerprint(repeated.fingerprint)}). The same call produces ` +
        "the same result, so the role was not reading its own output. Re-run the dispatch; if it " +
        "repeats, the prompt or the tool's contract needs the change.",
      telemetry: {
        trigger: "repeated_tool_call",
        tool: repeated.toolName,
        count: repeated.count,
        commit_calls: landedCommits,
      },
    };
  }

  const storm = toolStormRun(steps, TOOL_STORM_LIMIT);
  if (storm !== null) {
    return {
      trigger: "tool_storm",
      message:
        `tool-loop stopped: the role called \`${storm.toolName}\` ${storm.count} times in a row ` +
        "without anything in between. That is not a procedure. Re-run the dispatch; if it repeats, " +
        "the role is fighting a tool it cannot use.",
      telemetry: {
        trigger: "tool_storm",
        tool: storm.toolName,
        count: storm.count,
        commit_calls: landedCommits,
      },
    };
  }

  const budget = timeBudgetMsForRole(role);
  if (budget !== null && isWallClockBudgetExhausted(steps, budget)) {
    const elapsed = elapsedStepMs(steps);
    return {
      trigger: "wall_clock",
      message:
        `tool-loop stopped: the dispatch used ${Math.round(elapsed / 1000)}s of its ` +
        `${Math.round(budget / 1000)}s wall-clock budget across ${steps.length} steps. ` +
        "Re-run the dispatch; if it repeats, the work needs a smaller scope or a faster route.",
      telemetry: {
        trigger: "wall_clock",
        elapsed_ms: elapsed,
        budget_ms: budget,
        steps: steps.length,
        commit_calls: landedCommits,
      },
    };
  }

  return null;
}

/**
 * The fingerprint, shortened for a refusal line.
 *
 * A `write_file` fingerprint is the whole file body. A thrashing
 * `write_file` produces a multi-kilobyte refusal line, and that line ends
 * up in the audit trail and the CLI. The full fingerprint is not useful
 * there; the head of it and its length are.
 */
export function truncateFingerprint(fingerprint: string, limit = 160): string {
  if (fingerprint.length <= limit) return fingerprint;
  return `${fingerprint.slice(0, limit)}… (${fingerprint.length} chars)`;
}
