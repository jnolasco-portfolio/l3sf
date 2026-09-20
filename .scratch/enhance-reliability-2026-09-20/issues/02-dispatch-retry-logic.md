# 02: Implement retry logic for dispatch operations

**What to build:** The dispatch primitive will automatically retry worker invocations with exponential backoff when they time out (due to slow LLM responses) or are rate-limited, ensuring transient issues with LLMs do not halt the workflow. A new `RATE_LIMITED` error code will be introduced.

**Blocked by:** 01: Integrate jsonrepair for robust envelope extraction

Status: done

- [x] Install `@humanwhocodes/retry` dependency
- [x] Wrap `spawner(spawnOptions)` call in `runAgent` with retry logic
- [x] Configure retry on `TIMEOUT` and new `RATE_LIMITED` error codes
- [x] Implement exponential backoff (e.g., 5s, 10s, 20s delays)
- [x] Add `RATE_LIMITED` to `DispatchErrorCode`
- [x] Detect "All models exhausted" in stdout/stderr and map to `RATE_LIMITED`
- [x] Regression tests for retry behavior on timeout and rate limit

**Commit:** `92dc798` feat(dispatch): add retry logic for TIMEOUT and RATE_LIMITED errors

## Audit
