// Transient-failure retry (spec ADR-0010 / ticket 04). Wraps a model call in
// exponential backoff (5s → 10s → 20s, 3 attempts max) for TIMEOUT /
// RATE_LIMITED / NETWORK_TIMEOUT errors. The `retryDelayMs` option is the base
// delay (default 5_000); actual delays are `base * 2^(attempt-1)`.
import { AiError, type AiErrorCode } from "../../ai/errors.ts";

export interface TransientRetryOptions {
  // Number of total attempts (default 3). Attempts include the initial call.
  maxAttempts?: number;
  // Base delay in milliseconds (default 5000). Delays double each retry.
  retryDelayMs?: number;
}

/**
 * Checks if an error is transient (recoverable via retry): AiError with
 * code TIMEOUT, RATE_LIMITED, or NETWORK_TIMEOUT. Non-AiError or other codes
 * are considered fatal and propagate immediately.
 */
export function isTransientFailure(err: unknown): err is AiError {
  return (
    err instanceof AiError &&
    (err.code === "TIMEOUT" ||
      err.code === "RATE_LIMITED" ||
      err.code === "NETWORK_TIMEOUT")
  );
}

/**
 * Executes a function with transient-failure retries. Time delays between
 * attempts follow exponential backoff starting from `retryDelayMs`.
 * Throws the last error if all attempts fail.
 */
export async function withTransientRetry<T>(
  fn: () => Promise<T>,
  options: TransientRetryOptions = {},
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelayMs = options.retryDelayMs ?? 5_000;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!isTransientFailure(err) || attempt >= maxAttempts) {
        throw err;
      }
      const delayMs = baseDelayMs * Math.pow(2, attempt - 1);
      await sleep(delayMs);
    }
  }
  throw lastError;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}