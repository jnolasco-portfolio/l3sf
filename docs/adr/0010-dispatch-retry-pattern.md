---
status: accepted
---

# Dispatch retry pattern for transient failures

When a Worker invocation fails with `TIMEOUT` or `RATE_LIMITED`, the Dispatch Primitive retries with exponential backoff rather than failing immediately. This handles transient LLM provider issues (slow responses, rate limits on free tiers) without requiring human intervention.

## Context

During E2E validation with `openrouter/openrouter/free`, two classes of transient failure were observed:

1. **TIMEOUT**: The worker takes longer than the idle timeout (30 minutes) to produce output. Free-tier models can take 15+ minutes for complex role prompts.
2. **RATE_LIMITED**: The LLM provider returns rate-limit errors ("All models exhausted", "rate limited", "on cooldown") instead of a valid envelope.

Both are transient — retrying after a delay often succeeds. Other failures (`SPAWN_FAILED`, `ENVELOPE_VALIDATION_FAILED`, `ENVELOPE_EXTRACTION_FAILED`) are treated as permanent and not retried.

## Decision

The Dispatch Primitive (`lib/engine/dispatch.ts:runAgent`) wraps the worker invocation in a retry loop:

- **Max attempts**: 3
- **Base delay**: 5 seconds
- **Backoff**: Exponential (5s, 10s, 20s)
- **Retried errors**: `TIMEOUT`, `RATE_LIMITED`
- **Permanent errors**: All others surface immediately

Rate limit detection happens at the envelope extraction layer (`lib/engine/envelope.ts:isRateLimitedOutput`), which scans stdout for patterns like "All models exhausted", "rate limited", "on cooldown", or "too many requests". When detected, extraction returns `RATE_LIMITED` instead of `ENVELOPE_EXTRACTION_FAILED`.

## Considered options

- *No retry, fail fast* — rejected: free-tier LLMs are inherently unreliable; transient failures would cause unnecessary workflow interruptions.
- *Universal retry on all errors* — rejected: masks real problems (malformed envelopes, validation failures) and wastes time retrying things that won't succeed.
- *Selective retry on transient errors* — chosen: retries only the error classes that are empirically transient, fails fast on everything else.

## Consequences

- Workflows are more resilient to LLM provider instability without hiding real failures.
- The `RATE_LIMITED` error code is now part of the public `DispatchErrorCode` surface and may appear in audit logs.
- Retry delays add latency to transient failures (up to 35 seconds total: 5s + 10s + 20s).
- The `isRateLimitedOutput` function is exported for testing but is an internal detail; future providers may need their own rate-limit detection.
