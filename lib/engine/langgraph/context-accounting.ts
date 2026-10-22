// Context accounting for the typed tool loop (ticket
// `corridor-2026-10-22/19`).
//
// The trace already reports each step's `in=` tokens, so the growth of the
// conversation is visible — but not its source. A step can add a 40-character
// sentence, a 4 KB `write_file` body, or a 9 KB tool result, and the input
// token delta does not say which. Choosing what to compact without that split
// is guesswork, so the trace carries the split.
//
// Sizes are characters of the payload the model re-reads, not tokens: the
// provider tokenizer is not exposed here, and a character count is enough to
// separate the parts by an order of magnitude.

/** What one step added to the conversation, in characters. */
export interface ContextSizes {
  /** Assistant text parts, concatenated. */
  readonly text: number;
  /** Every tool call's arguments, JSON-encoded. */
  readonly toolArgs: number;
  /** Every tool result's output, JSON-encoded. */
  readonly toolResults: number;
  /** Tool-result characters per tool name. */
  readonly perTool: Readonly<Record<string, number>>;
}

/** The slice of an AI SDK step this module reads. */
export interface AccountableStep {
  readonly text?: string;
  readonly toolCalls?: ReadonlyArray<{ readonly toolName: string; readonly input?: unknown }>;
  readonly toolResults?: ReadonlyArray<{ readonly toolName: string; readonly output?: unknown }>;
}

function charCount(value: unknown): number {
  if (value === undefined || value === null) return 0;
  if (typeof value === "string") return value.length;
  try {
    const encoded = JSON.stringify(value);
    return typeof encoded === "string" ? encoded.length : 0;
  } catch {
    return String(value).length;
  }
}

/** Measures what one step added to the conversation. */
export function contextSizesOf(step: AccountableStep): ContextSizes {
  const perTool: Record<string, number> = {};
  let toolArgs = 0;
  for (const call of step.toolCalls ?? []) {
    toolArgs += charCount(call.input);
  }
  let toolResults = 0;
  for (const result of step.toolResults ?? []) {
    const size = charCount(result.output);
    toolResults += size;
    perTool[result.toolName] = (perTool[result.toolName] ?? 0) + size;
  }
  return { text: charCount(step.text), toolArgs, toolResults, perTool };
}

/** The `top=` clause: the three largest tool-result contributors, descending. */
export function formatTopTools(
  perTool: Readonly<Record<string, number>>,
  limit = 3,
): string {
  const entries = Object.entries(perTool)
    .filter(([, size]) => size > 0)
    .sort((left, right) => right[1] - left[1])
    .slice(0, limit);
  return entries.map(([name, size]) => `${name}:${size}`).join(",") || "none";
}

/** The per-step trace clause. */
export function formatContextSizes(sizes: ContextSizes): string {
  return (
    `ctx=text:${sizes.text} tool_args:${sizes.toolArgs} ` +
    `tool_results:${sizes.toolResults} top=${formatTopTools(sizes.perTool)}`
  );
}

/** Sums a run's steps. */
export function sumContextSizes(steps: readonly ContextSizes[]): ContextSizes {
  const perTool: Record<string, number> = {};
  let text = 0;
  let toolArgs = 0;
  let toolResults = 0;
  for (const step of steps) {
    text += step.text;
    toolArgs += step.toolArgs;
    toolResults += step.toolResults;
    for (const [name, size] of Object.entries(step.perTool)) {
      perTool[name] = (perTool[name] ?? 0) + size;
    }
  }
  return { text, toolArgs, toolResults, perTool };
}
