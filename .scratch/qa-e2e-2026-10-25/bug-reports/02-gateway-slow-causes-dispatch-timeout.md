# Bug: Gateway slowness causes dispatch timeouts

**Found during:** qa-e2e-2026-10-25 (Phase C3 implement), 2026-10-25
**Component:** lib/engine/opencode-carrier.ts, lemonade gateway
**Severity:** medium
**Status:** Reported

## Symptom

Live dispatches through the lemonade gateway at http://lemonade:13305/v1 are extremely slow:
- Simple `/v1/models` request: instant
- Simple `/v1/chat/completions` with 10 tokens: ~30 seconds
- Full triage dispatch (multiple tool calls + response): often exceeds 120s timeout

This causes `DISPATCH_FAILED` with `SPAWN_FAILED — the l3sf bridge did not report connected within 60000 ms`.

## Root cause

The Lemonade gateway is overloaded or running on constrained hardware. Each LLM call takes 30+ seconds, and a typical dispatch needs 3-5 LLM calls (probe, triage reasoning, triage output). Total time exceeds the default 120s dispatch timeout.

Additionally, multiple stale `l3sf-mcp.ts` processes accumulated during the sweep, each holding resources and potentially interfering with new bridge connections.

## Impact

- Full QA sweeps are impractical without increasing timeouts significantly
- Manual intervention needed to clear stale bridge processes between dispatches
- Long-running dispatches (implement, verify) are especially affected

## Workaround

1. Increase `L3SF_OPENAI_TIMEOUT_MS` to 1800000 (already set)
2. Increase `L3SF_BRIDGE_READY_TIMEOUT_MS` if needed (default 60000ms)
3. Clear stale `.lock` files and `l3sf-mcp.ts` processes between dispatches
4. Run dispatches sequentially, not in parallel

## Fix options

1. Add a configurable dispatch timeout (currently hardcoded in carrier)
2. Add bridge process cleanup before each dispatch
3. Improve gateway performance (infrastructure issue)
