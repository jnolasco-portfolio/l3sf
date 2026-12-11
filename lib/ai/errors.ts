// AI SDK error taxonomy (ticket 02). The Vercel AI SDK's own error classes
// (APICallError, RetryError, ...) are transient and noisy to match against;
// the Engine translates them into these stable, typed codes
// so verb handlers and the dispatch layer can classify refusals without
// importing the SDK.
//
// Codes:
//   MODEL_NOT_CONFIGURED — no model id resolved (missing L3SF_MODEL /
//                          l3sf.config.json `model`) or the id names a
//                          provider with no `@ai-sdk` adapter wired in
//                          `lib/ai/provider.ts`. Construction-time refusal.
//   RATE_LIMITED         — the provider is throttling (429 / quota).
//   TIMEOUT              — the model call exceeded its budget and was
//                          aborted.
//   NETWORK_TIMEOUT      — the HTTP request was aborted by the provider
//                          adapter's own timeout.
//
// There is no retry loop in the dispatcher (ADR-0011 retired the subprocess
// carrier's backoff; ADR-0030 retired the native tool loop). A transient
// code names the failure family for the operator — it does not imply the
// Engine retries it.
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