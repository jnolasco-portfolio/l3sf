// Tool-result compaction for the typed tool loop (ticket
// `corridor-2026-10-22/20`).
//
// The loop re-sends the whole conversation on every step, so every tool
// result is paid for again on every later step. Run 6's implement dispatch
// measured the shape: 64,464 of the 87,609 characters the run added were
// tool results (73.6%), and `read_file` alone was 79% of those. The prompt
// ended 3.6× larger than it started for no added information — the model
// had already acted on those results.
//
// The policy keeps the working set verbatim and replaces older results with
// a marker that says what was there and how to get it back. Nothing is
// lost: the tool can be re-run. The point is that the model decides to
// re-read, instead of every step paying for a result nobody reads.
//
// This module is pure — the input messages are never mutated. The loop
// hands the compacted array to one step; the SDK's own history stays intact,
// so the anti-thrash guards still see what actually happened.

import type { ModelMessage } from "ai";

/** How much tool-result text stays in the prompt, and what is always kept. */
export interface CompactionOptions {
  /** Characters of tool-result output retained across all messages. */
  readonly budgetChars: number;
  /** Newest tool-result messages never elided, whatever the budget. */
  readonly keepRecentSteps: number;
}

/**
 * 24,000 characters is at least twice the longest legitimate observation
 * for this loop's roles: an implement step reading a 10 KB source file.
 * Four recent messages cover the working set of a TDD cycle (read, edit,
 * test, read).
 */
export const DEFAULT_COMPACTION: CompactionOptions = {
  budgetChars: 24_000,
  keepRecentSteps: 4,
};

/** What compaction did to one prompt. */
export interface CompactionResult {
  /** The messages to send for this step. */
  readonly messages: ModelMessage[];
  /** Characters removed by elision. */
  readonly elidedChars: number;
  /** Tool results replaced by a marker. */
  readonly elidedResults: number;
}

/** The environment switch, in characters; `0` disables compaction. */
export const COMPACTION_BUDGET_ENV = "DSF_CONTEXT_BUDGET_CHARS";

/**
 * Reads the budget from the environment. Unset or unparsable keeps the
 * default; `0` turns compaction off (the A/B switch).
 */
export function compactionOptionsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): CompactionOptions | null {
  const raw = env[COMPACTION_BUDGET_ENV];
  if (raw === undefined || raw.trim() === "") return DEFAULT_COMPACTION;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_COMPACTION;
  if (parsed === 0) return null;
  return { ...DEFAULT_COMPACTION, budgetChars: parsed };
}

/** Characters of a tool result's output, JSON-encoded when it is not text. */
function outputChars(output: unknown): number {
  if (typeof output === "string") return output.length;
  if (output === null || output === undefined) return 0;
  // Tool results arrive as `{ type: "text" | "json", value }`. The payload
  // is what the model re-reads; the wrapper is bookkeeping.
  if (typeof output === "object" && "type" in output && "value" in output) {
    return outputChars((output as { value: unknown }).value);
  }
  try {
    const encoded = JSON.stringify(output);
    return typeof encoded === "string" ? encoded.length : 0;
  } catch {
    return String(output).length;
  }
}

/** The text that stands in for an elided result. */
export function elisionMarker(toolName: string, chars: number): string {
  return (
    `[elided: ${toolName} returned ${chars} characters here. ` +
    `Re-run ${toolName} with the same arguments to read it again.]`
  );
}

function toolResultSize(message: ModelMessage): number {
  if (message.role !== "tool" || typeof message.content === "string") return 0;
  let total = 0;
  for (const part of message.content) {
    if (part.type === "tool-result") total += outputChars(part.output);
  }
  return total;
}

/**
 * Elides the oldest tool results until the retained set fits the budget.
 * The newest `keepRecentSteps` tool-result messages are always kept.
 */
export function compactToolResults(
  messages: readonly ModelMessage[],
  options: CompactionOptions = DEFAULT_COMPACTION,
): CompactionResult {
  // Newest-first order of the messages that carry tool results.
  const resultIndices: number[] = [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message === undefined) continue;
    if (message.role === "tool" && typeof message.content !== "string") {
      resultIndices.push(index);
    }
  }

  let keptChars = 0;
  let elidedChars = 0;
  let elidedResults = 0;
  const replacements = new Map<number, ModelMessage>();

  resultIndices.forEach((index, rank) => {
    const message = messages[index];
    if (message === undefined || message.role !== "tool") return;
    if (typeof message.content === "string") return;

    const size = toolResultSize(message);
    const withinRecent = rank < options.keepRecentSteps;
    if (withinRecent || keptChars + size <= options.budgetChars) {
      keptChars += size;
      return;
    }

    const compacted = message.content.map((part) => {
      if (part.type !== "tool-result") return part;
      const chars = outputChars(part.output);
      elidedChars += chars;
      elidedResults += 1;
      return { ...part, output: { type: "text" as const, value: elisionMarker(part.toolName, chars) } };
    });
    replacements.set(index, { ...message, content: compacted });
  });

  if (replacements.size === 0) {
    return { messages: messages as ModelMessage[], elidedChars: 0, elidedResults: 0 };
  }
  const out = messages.map((message, index) => replacements.get(index) ?? message);
  return { messages: out, elidedChars, elidedResults };
}
