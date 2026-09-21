---
status: accepted
---

# Dispatch retry pattern for transient failures

When a Worker invocation fails with `TIMEOUT` or `RATE_LIMITED`, the Dispatch Primitive retries with exponential backoff rather than failing immediately. This handles transient LLM provider issues (slow responses, rate limits on free tiers) without requiring human intervention.

## Context

During E2E validation with `openrouter/openrouter/free`, three classes of transient failure were observed:

1. **TIMEOUT**: The worker takes longer than the idle timeout (30 minutes) to produce output. Free-tier models can take 15+ minutes for complex role prompts.
2. **RATE_LIMITED**: The LLM provider returns rate-limit errors ("All models exhausted", "rate limited", "on cooldown") instead of a valid envelope.
3. **No-envelope emission**: The worker produces stdout with no `<agent_result>` envelope at all — a stray `</agent_result>` with no opening tag, bare prose, or an empty stream. The model flaked and the next attempt usually succeeds.

All three are transient — retrying after a delay often succeeds. Other failures (`SPAWN_FAILED`, `ENVELOPE_VALIDATION_FAILED`, and the `ENVELOPE_MALFORMED_JSON`/`ENVELOPE_NOT_FOUND` classes collapsed into `ENVELOPE_EXTRACTION_FAILED`) are treated as permanent and not retried.

## Decision

The Dispatch Primitive (`lib/engine/dispatch.ts:runAgent`) wraps the worker invocation in a retry loop:

- **Max attempts**: 3
- **Base delay**: 5 seconds
- **Backoff**: Exponential (5s, 10s, 20s)
- **Retried errors**: `TIMEOUT`, `RATE_LIMITED`, and `ENVELOPE_EXTRACTION_FAILED` whose `cause.code === "ENVELOPE_NOT_FOUND"`
- **Permanent errors**: all others surface immediately

The no-envelope class is isolated from the rest of `ENVELOPE_EXTRACTION_FAILED` by inspecting the attached `ExtractError` cause: an emission that contains no envelope at all is a model flake and is retried, while `ENVELOPE_MALFORMED_JSON` and `ENVELOPE_VALIDATION_FAILED` mean an envelope WAS emitted but is broken — a systematic model bug (e.g. ticket 12's `dependencies` as object instead of array) that must surface, not be masked by a retry.

Rate limit detection happens at the envelope extraction layer (`lib/engine/envelope.ts:isRateLimitedOutput`), which scans stdout for patterns like "All models exhausted", "rate limited", "on cooldown", or "too many requests". When detected, extraction returns `RATE_LIMITED` instead of `ENVELOPE_EXTRACTION_FAILED`. When extraction fails with no envelope and the worker's **stderr** carries the same patterns (e.g. opencode prints the whole-family exhaustion banner to stderr while stdout stays empty), `lib/engine/dispatch.ts` reclassifies the failure as `RATE_LIMITED` so the refusal is actionable and the retry path applies.

## Considered options

- *No retry, fail fast* — rejected: free-tier LLMs are inherently unreliable; transient failures would cause unnecessary workflow interruptions.
- *Universal retry on all errors* — rejected: masks real problems (malformed envelopes, validation failures) and wastes time retrying things that won't succeed.
- *Selective retry on transient errors* — chosen: retries only the error classes that are empirically transient, fails fast on everything else.

## Consequences

- Workflows are more resilient to LLM provider instability without hiding real failures.
- The `RATE_LIMITED` error code is now part of the public `DispatchErrorCode` surface and may appear in audit logs.
- Retry delays add latency to transient failures (up to 35 seconds total: 5s + 10s + 20s).
- The `isRateLimitedOutput` function is exported for testing but is an internal detail; future providers may need their own rate-limit detection.
- The no-envelope extraction class is retried at the cost of up to three spawns of the worker; a systematic garbage emitter still surfaces after 3 attempts.
- `ENVELOPE_MALFORMED_JSON` and `ENVELOPE_VALIDATION_FAILED` remain terminal, so structural model defects (e.g. ticket 12) are still caught by E2E rather than retried away.
