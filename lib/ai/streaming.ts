// Streaming wrapper (ticket 02). A thin facade over the Vercel AI SDK's
// `streamText` so the Engine's subgraph nodes depend on one import path
// (and a place to hang retry/telemetry middleware later) instead of the SDK
// directly. No role consumes streams yet — the planner uses `generateObject`
// — this exists so the first streaming role (ticket 04+) has a typed seam.
import { streamText, type LanguageModel } from "ai";

export interface StreamModelTextOptions {
  // The configured model (resolved via `lib/ai/provider.ts:getModel`).
  model: LanguageModel;
  // Optional system prompt prepended to the model's system message.
  system?: string;
  // The user-visible prompt to stream a response for.
  prompt: string;
  // Optional generation knobs, passed through verbatim.
  maxOutputTokens?: number;
  temperature?: number;
}

// Thin pass-through wrapper. Returns the SDK's `StreamTextResult` (an async
// iterable that also resolves `text`, `usage`, `finishReason`, ...).
export function streamModelText(options: StreamModelTextOptions) {
  return streamText({
    model: options.model,
    system: options.system,
    prompt: options.prompt,
    ...(options.maxOutputTokens !== undefined ? { maxOutputTokens: options.maxOutputTokens } : {}),
    ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
  });
}