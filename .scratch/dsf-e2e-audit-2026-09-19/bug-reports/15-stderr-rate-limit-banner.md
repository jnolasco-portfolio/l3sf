# Bug report: provider-exhaustion banner on stderr misclassified as no-envelope

## Summary

During the 2026-09-20 E2E re-run (Phase B, intake 01), the worker failed with
the openrouter whole-family exhaustion banner, but the failure was classified
`ENVELOPE_EXTRACTION_FAILED — no opencode text events found` instead of
`RATE_LIMITED`:

```
{... "refusalCode":"INTAKE_DISPATCH_REFUSED","message":"dispatch failed:
ENVELOPE_EXTRACTION_FAILED ... no opencode text events found; stderr: ...
Error: All models exhausted: 35 routes checked (19 rate-limited or on
cooldown, ...)"}
```

The banner is printed to **stderr** while stdout is empty. `isRateLimitedOutput`
(`lib/engine/envelope.ts`) only scans stdout, so the rate-limit signal is
missed and the failure lands in the `ENVELOPE_NOT_FOUND` class
(misleading refusal; the "add more API keys / wait for rate limits" guidance
is invisible to the caller).

## Steps to reproduce

Run `bash /tmp/capstone-todo/e2e/dsf-e2e.sh` while the provider is exhausted;
the intake refusal reports "no opencode text events found" even though the
stderr tail plainly says "All models exhausted ... wait for rate limits to
reset".

## Expected behavior

When extraction yields no envelope and the worker **stderr** carries a
rate-limit / exhaustion pattern, the dispatch failure is classified
`RATE_LIMITED` (mirroring the stdout detection), so the retry path applies and
the refusal message tells the caller to wait.

## Observed behavior

Classified `ENVELOPE_EXTRACTION_FAILED`; the caller sees a confusing
no-envelope reason.

## Root cause

`lib/engine/dispatch.ts` maps extraction errors to dispatch codes via
`extractErrorToDispatchCode`, which never inspects `result.stderr`.
`isRateLimitedOutput` scans stdout only.

## Suggested fix

In `runAgentInternal`, when extraction fails and
`isRateLimitedOutput(result.stderr)` is true, throw `RATE_LIMITED` with the
stderr tail appended (stdout-empty case), mirroring the stdout detection.

## Source location

- `lib/engine/dispatch.ts` — extraction-failure path (`extractErrorToDispatchCode`)
- `lib/engine/envelope_impl/extractor.ts` — `isRateLimitedOutput` (stdout-only)