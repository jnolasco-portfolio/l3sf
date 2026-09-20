# Bug report: ENVELOPE_EXTRACTION_FAILED hides the real cause (worker stderr is dropped)

## Summary

When the opencode worker produces no stdout (e.g. `All models exhausted: ... rate-limited or on cooldown ...` printed by opencode to **stderr**), the dispatch primitive surfaces only:

```
ENVELOPE_EXTRACTION_FAILED — dispatch(triage): ENVELOPE_EXTRACTION_FAILED — no opencode text events found
```

The worker's stderr — which contains the actual root cause (rate limit, cooldown, model error) — is never surfaced. In `lib/engine/dispatch.ts` the `DispatchError` for extraction failure carries only `extract.error.reason`; `result.stderr` is dropped.

## Steps to reproduce

1. Drive the E2E driver at `/tmp/capstone-todo/e2e/dsf-e2e.sh` while `openrouter/free` is rate-limited.
2. Phase B intake of ticket 01 fails with `ENVELOPE_EXTRACTION_FAILED — no opencode text events found`.
3. The observable cause (opencode printing `All models exhausted: 11 routes checked (6 rate-limited or on cooldown, 5 model lacks tool-calling)`) lives on the worker's stderr, which the intake refusal message does not include.

## Expected behavior

The `DispatchError("ENVELOPE_EXTRACTION_FAILED")` reason (or a `cause`) should carry a bounded tail of the worker's stderr so operators can distinguish infra failures (rate limit) from genuine envelope shape problems without re-running by hand.

## Observed behavior

Only the stdout-scan result is reported; stderr is discarded once extraction fails.

## Root cause

`lib/engine/dispatch.ts:runAgent` computes `result` (which has `stdout` + `stderr`) but on the extraction-failure branch constructs the error from `extract.error.reason` only. `result.stderr` is available at that point but unused.

## Suggested fix

In `lib/engine/dispatch.ts` extraction-failure branch, append a truncated tail of `result.stderr` (e.g. last ~400 chars) to the `DispatchError` reason or to `cause`. Update the dispatch fixture tests that assert failure reasons if they pin the exact string.

## Source location

- `lib/engine/dispatch.ts:runAgent` (extraction-failure branch, ~line 325-330)
- `lib/engine/spawn.ts:run` (captures `stdout`/`stderr` already)