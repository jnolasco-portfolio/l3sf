# 04: openrouter/free rate limit causes dispatch to fail with ENVELOPE_EXTRACTION_FAILED

The `openrouter/openrouter/free` model used by the E2E driver is rate-limited (6 routes rate-limited or on cooldown, 5 lacks tool-calling, 284 models skipped: no key configured). The opencode worker returns the error to stdout but produces no `<agent_result>` envelope, so `extractEnvelope` returns `ENVELOPE_EXTRACTION_FAILED — no opencode text events found`.

**Found during E2E on 2026-09-19** (`/tmp/capstone-todo/e2e/dsf-e2e.sh` Phase B). Bug report at `.scratch/dsf-e2e-audit-2026-09-19/bug-reports/04-openrouter-rate-limit.md` has the full reproducer.

**What to build:**

1. In `lib/engine/envelope.ts`, detect the `All models exhausted` error string in stdout and return a typed refusal code (e.g., `RATE_LIMITED`).
2. In `lib/engine/dispatch.ts`, propagate the new refusal code as a `DispatchError("RATE_LIMITED")`.
3. Add a regression test that asserts the typed refusal surfaces.
4. Update the E2E driver to detect the refusal code and skip the rest of the run (or retry after a configurable delay).

**Blocked by:** None.

**Status:** done

**Resolved:** 2026-09-20 as part of `enhance-reliability-2026-09-20` feature. Retry logic in commit `92dc798` handles rate limits via `RATE_LIMITED` error code with exponential backoff.

- [x] `extractEnvelope` detects "All models exhausted" in stdout and returns `RATE_LIMITED`.
- [x] `DispatchError("RATE_LIMITED")` is raised when the worker output indicates rate limiting.
- [x] Regression test asserts the typed refusal.
- [x] E2E driver handles the `RATE_LIMITED` refusal gracefully.
- [x] Bug report referenced from PR description.

## Audit

