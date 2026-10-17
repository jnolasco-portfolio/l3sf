// Pure helpers shared by the probes and the report: wire-shape detection,
// stall detection, verbatim-quote verification, and tool-argument validation
// against the canonical tool input schemas (lib/engine/seams/tools.ts).
//
// These functions are deliberately framework-free and side-effect-free so the
// test suite can drive them with canned HTTP stubs.
import type { z } from "../../lib/zod.ts";

// A structured tool call as an OpenAI-compatible chat-completions endpoint
// emits it (`message.tool_calls[]`).
export interface ToolCallWire {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

// `message.tool_calls` validated for the probe's purposes. Returns null when
// the message carried no structured calls (text-form invocation, or prose).
export function structuredToolCalls(message: {
  tool_calls?: unknown;
}): ToolCallWire[] | null {
  const calls = message.tool_calls;
  if (!Array.isArray(calls) || calls.length === 0) return null;
  const toolCalls: ToolCallWire[] = [];
  for (const raw of calls) {
    if (typeof raw !== "object" || raw === null) return null;
    const call = raw as Record<string, unknown>;
    if (typeof call.id !== "string" || call.type !== "function") return null;
    const fn = call.function as Record<string, unknown> | undefined;
    if (
      fn === undefined ||
      typeof fn !== "object" ||
      typeof fn.name !== "string" ||
      typeof fn.arguments !== "string"
    ) {
      return null;
    }
    toolCalls.push({
      id: call.id,
      type: "function",
      function: { name: fn.name, arguments: fn.arguments },
    });
  }
  return toolCalls;
}

// A stall is the same (tool name, args JSON) pair repeated back-to-back
// `maxRepeats` or more times — the loop is re-issuing one call forever instead
// of making progress (the Ornith-9B D-probe failure mode: re-called read_file
// with the same args and never reached a terminal).
export function detectStall(
  calls: readonly { name: string; args: string }[],
  maxRepeats: number,
): boolean {
  if (calls.length < maxRepeats) return false;
  let run = 1;
  for (let i = 1; i < calls.length; i += 1) {
    const prev = calls[i - 1]!;
    const cur = calls[i]!;
    if (prev.name === cur.name && prev.args === cur.args) {
      run += 1;
      if (run >= maxRepeats) return true;
    } else {
      run = 1;
    }
  }
  return false;
}

// Collapses all whitespace runs to single spaces (the orchestrator's
// body_quote guard normalizes whitespace before substring matching).
export function normalizeWhitespace(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}

// True when `quote` is a verbatim substring of `body` under whitespace
// normalization. Typos and paraphrases never match — a hallucinated quote
// fails the probe exactly as it fails the orchestrator's guard.
export function isVerbatimSubstring(quote: string, body: string): boolean {
  const needle = normalizeWhitespace(quote);
  if (needle.length === 0) return false;
  return normalizeWhitespace(body).includes(needle);
}

// Extracts the first JSON object from a model's parse-phase content: strips
// markdown fences, then slices from the first `{` to the last `}` and parses.
// Throws with a descriptive error when no parseable object is present.
export function extractEnvelopeJson(content: string): unknown {
  let text = content.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/m.exec(text);
  if (fence !== null && fence[1] !== undefined) {
    text = fence[1].trim();
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("no JSON object found in model output");
  }
  const slice = text.slice(start, end + 1);
  try {
    return JSON.parse(slice);
  } catch (cause) {
    throw new Error(
      `model output did not parse as JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
  }
}

// Parses every tool call's `arguments` JSON; the schema validator below needs
// real objects to run against the Zod input schemas.
export function parseToolCallArgs(call: ToolCallWire): unknown {
  return JSON.parse(call.function.arguments);
}

// Validates every emitted tool call's arguments against the tool's canonical
// Zod input schema. Returns the list of offending calls (empty = all valid).
// A model that emits structured tool calls whose arguments fail the tool's own
// input schema is non-compliant even though it "uses tools".
export function validateToolCallArgs(
  calls: readonly ToolCallWire[],
  inputSchemaByName: ReadonlyMap<string, z.ZodTypeAny>,
): readonly ToolCallWire[] {
  const bad: ToolCallWire[] = [];
  for (const call of calls) {
    const schema = inputSchemaByName.get(call.function.name);
    if (schema === undefined) {
      bad.push(call);
      continue;
    }
    let parsed: unknown;
    try {
      parsed = parseToolCallArgs(call);
    } catch {
      bad.push(call);
      continue;
    }
    const result = schema.safeParse(parsed);
    if (!result.success) bad.push(call);
  }
  return bad;
}

// Reads a dot-delimited slot out of a parsed envelope (e.g.
// "triage_analysis.body_quote"). Returns undefined when the path does not
// resolve or the slot is not a string.
export function readSlot(envelope: unknown, path: string): string | undefined {
  let current: unknown = envelope;
  for (const segment of path.split(".")) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return typeof current === "string" ? current : undefined;
}