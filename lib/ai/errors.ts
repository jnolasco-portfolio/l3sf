// AI SDK error taxonomy (ticket 02). The Vercel AI SDK's own error classes
// (APICallError, RetryError, ...) are transient and noisy to match against;
// the Engine's subgraph nodes translate them into these stable, typed codes
// so verb handlers and the repair loop can classify refusals without
// importing the SDK.
//
// Codes:
//   MODEL_NOT_CONFIGURED — no model id resolved (missing DSF_MODEL /
//                          dsf.config.json `model`) or the id names a
//                          provider with no `@ai-sdk` adapter wired in
//                          `lib/ai/provider.ts`. Construction-time refusal.
//   RATE_LIMITED         — the provider is throttling (429 / quota). A
//                          transient failure: retried with backoff.
//   TIMEOUT              — the model call exceeded its budget and was
//                          aborted. A transient failure: retried with
//                          backoff.
export type AiErrorCode = "MODEL_NOT_CONFIGURED" | "RATE_LIMITED" | "TIMEOUT" | "NETWORK_TIMEOUT";

export class AiError extends Error {
  readonly code: AiErrorCode;
  constructor(
    code: AiErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "AiError";
    this.code = code;
  }
}

export function isAiError(err: unknown): err is AiError {
  return err instanceof AiError;
}