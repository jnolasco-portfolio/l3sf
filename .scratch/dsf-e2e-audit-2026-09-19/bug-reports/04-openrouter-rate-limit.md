# Bug report: openrouter/free rate limit causes opencode worker to produce no output

## Summary

During the 2026-09-19 E2E re-run, the opencode worker produces no stdout when the `openrouter/openrouter/free` model is rate-limited. The worker just hangs and eventually the idle timeout kills it.

## Steps to reproduce

1. Start with a fresh Target repo at `/tmp/capstone-todo`
2. Set `OPENROUTER_API_KEY` in the environment
3. Run `bash /tmp/capstone-todo/e2e/dsf-e2e.sh`
4. Observe Phase B intake of ticket 01 fail with `ENVELOPE_EXTRACTION_FAILED — no opencode text events found`
5. Inspect the opencode output — it returns: `Error: All models exhausted: 11 routes checked (6 rate-limited or on cooldown, 5 model lacks tool-calling). Add more API keys or wait for rate limits to reset. Soonest reset ~6m.`

## Expected behavior

The worker should produce a parseable envelope, or the harness should detect the rate-limit error and refuse cleanly with a typed refusal code.

## Observed behavior

The worker produces no stdout, the spawn.run idle timeout eventually kills the worker (or now waits 30 min), and the dispatch primitive fails with `ENVELOPE_EXTRACTION_FAILED — no opencode text events found`.

## Root cause

The `openrouter/openrouter/free` model is rate-limited. The opencode CLI returns the error to stdout but the DSF envelope extraction expects a JSON envelope inside `<agent_result>` tags. When no envelope is produced, extraction fails.

## Suggested fix

1. Detect the "All models exhausted" error in the spawn.ts or envelope.ts and surface a typed `DispatchError("RATE_LIMITED")` refusal.
2. Or add retry-with-backoff logic in the dispatch primitive.
3. Or allow the E2E driver to specify a different model.

## Source location

- `lib/engine/dispatch.ts` — the dispatch primitive
- `lib/engine/envelope.ts:extractEnvelope` — the envelope extraction
- `lib/engine/providers/opencode.ts` — the opencode provider
