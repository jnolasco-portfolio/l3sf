// Failed tool calls in the typed tool loop (ticket
// `corridor-2026-10-22/21`).
//
// The anti-thrash guards refuse a loop when a tool fails repeatedly, and the
// refusal names the tool. That is enough to stop a run and not enough to fix
// it: run C's verify was refused twice over `run_command`, the trace showed
// `tool_results:0` with 0 ms of tool time, and neither the command nor the
// error was anywhere the operator could read. The next move was a re-run.
//
// This module turns a step's `tool-error` parts into one readable line each.
// Arguments and messages are bounded: a trace that can print a whole file
// body is a trace that hides the failure in its own output.

/** One failed tool call, as the trace reports it. */
export interface ToolFailure {
  readonly toolName: string;
  /** JSON-encoded arguments, truncated. */
  readonly argsSummary: string;
  /** The thrown error's message, truncated. */
  readonly errorMessage: string;
}

/** Characters of the argument summary kept in a trace line. */
export const ARGS_SUMMARY_LIMIT = 200;
/** Characters of the error message kept in a trace line. */
export const ERROR_MESSAGE_LIMIT = 400;

/** The slice of an AI SDK step's content this module reads. */
export interface FailurePart {
  readonly type: string;
  readonly toolName?: string;
  readonly input?: unknown;
  readonly error?: unknown;
}

/** Truncates and says what was dropped, so a clipped value is not read as a short one. */
export function truncate(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}…(+${text.length - limit} chars)`;
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.message === "" ? error.name : error.message;
  }
  if (typeof error === "string") return error;
  if (error === undefined || error === null) return "(no error reported)";
  try {
    const encoded = JSON.stringify(error);
    return typeof encoded === "string" ? encoded : String(error);
  } catch {
    return String(error);
  }
}

function describeArgs(input: unknown): string {
  if (input === undefined) return "{}";
  try {
    const encoded = JSON.stringify(input);
    return typeof encoded === "string" ? encoded : String(input);
  } catch {
    return String(input);
  }
}

/** Every failed call in a step's content, in order. */
export function toolFailuresOf(content: readonly FailurePart[]): ToolFailure[] {
  const failures: ToolFailure[] = [];
  for (const part of content) {
    if (part.type !== "tool-error") continue;
    failures.push({
      toolName: part.toolName ?? "(unknown tool)",
      argsSummary: truncate(describeArgs(part.input), ARGS_SUMMARY_LIMIT),
      errorMessage: truncate(describeError(part.error), ERROR_MESSAGE_LIMIT),
    });
  }
  return failures;
}

/** The trace line for one failure. */
export function formatToolFailure(failure: ToolFailure): string {
  return (
    `[typed-tool-loop]   failed ${failure.toolName} ` +
    `args=${failure.argsSummary} error="${failure.errorMessage}"`
  );
}
