// Two-phase typed tool loop (ADR-0026). llama.cpp (Lemonade) cannot serve
// `tools` + `response_format` on the same model request (grammar compile
// failure: 400 in 0.0s). The fix is structural: the wire shape the model
// sees is split into two phases, each carrying exactly one of those
// fields.
//
//   Phase 1: ToolLoopAgent with `tools` + `instructions`, NO `output`.
//            `response_format` is absent ⇒ the server compiles a plain
//            chat-completion grammar and the tool loop runs end-to-end.
//   Phase 2: generateText with `output: Output.object({ schema: <flat
//            per-role arm> })`, NO `tools`. `response_format` is the
//            only structured field on the wire; the model emits a typed
//            envelope parsed in one step.
//
// `responseMessages` from the tool loop carries only assistant/tool
// messages (no system, no original user prompt). Phase 2 re-attaches
// `system: instructions` and appends a final user instruction so the
// model can resolve the schema.
//
// Parse failure in phase 2 (NoObjectGeneratedError) is the single
// contract boundary the dispatch relies on: a malformed / wrong-kind /
// out-of-shape emission surfaces immediately, no repair loop, no silent
// fallback. The optional `correctivePrompt?` re-runs phase 2 once with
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
  type LanguageModel,
  type ToolSet,
} from "ai";
import type { z } from "zod";

import { withTransientRetry } from "./transient-retry.ts";

export interface TypedToolLoopOptions<S extends z.ZodType = z.ZodType> {
  /** Model used for both phases. */
  model: LanguageModel;
  /** Role tools available to the agent in phase 1. Tools are absent in phase 2. */
  tools: ToolSet;
  /** System instructions for both phases. Re-attached in phase 2 because
   *  `responseMessages` does not include the system message. */
  instructions: string;
  /** User prompt for phase 1. Carries the role's TOOL_LOOP_PROMPT shape. */
  prompt: string;
  /** Flat per-role envelope schema. Phase 2 parses the model's emission
   *  against this single object schema (ADR-0026 §3). */
  schema: S;
  /** Optional transient-retry config (TIMEOUT / RATE_LIMITED). */
  retry?: { retryDelayMs?: number };
  /** Optional final user instruction appended to phase-2 messages
   *  before the schema is resolved. If absent, a default
   *  "finalize" instruction is used. */
  finalizePrompt?: string;
  /** Optional corrective prompt: re-runs phase 2 once with this appended
   *  when the first phase-2 call fails with `NoObjectGeneratedError`.
   *  Without it, parse failure propagates and the dispatch refuses. */
  correctivePrompt?: string;
}

const DEFAULT_FINALIZE_PROMPT =
  "Return your final typed envelope as a single JSON object that satisfies the required schema. No prose, no markdown, no code fences.";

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
  } = options;

  // Phase 1 — tools-only turns.
  const agent = new ToolLoopAgent({ model, tools, instructions });
  const loop = await withTransientRetry(
    () => agent.generate({ prompt }),
    retry,
  );

  // Phase 2 — schema-only turn. Tools are absent, so `response_format` is
  // the only structured field on the wire.
  const conclude = (extra?: string) =>
    generateText({
      model,
      system: instructions,
      messages: [
        ...loop.responseMessages,
        { role: "user", content: extra ?? finalizePrompt },
      ],
      output: Output.object({ schema }),
    });

  try {
    const result = await withTransientRetry(() => conclude(), retry);
    return result.output as z.infer<S>;
  } catch (err) {
    // Corrective round: only fires on a parse/schema rejection from phase
    // 2. Transient failures are already handled by `withTransientRetry`
    // (TIMEOUT / RATE_LIMITED); non-NoObjectGeneratedError non-transient
    // failures (network, provider 5xx) propagate so the dispatch can map
    // them to a typed DispatchError.
    if (correctivePrompt === undefined) throw err;
    if (!NoObjectGeneratedError.isInstance(err)) throw err;
    const corrected = await withTransientRetry(
      () => conclude(correctivePrompt),
      retry,
    );
    return corrected.output as z.infer<S>;
  }
}
