# Bug report 05 — `bin/l3sf-mcp.ts` exits on stdin EOF, killing in-flight `l3sf_refine` responses

**Sweep:** `qa-e2e-quick-2026-10-19-rerun` Phase B (Ling greenfield rerun), 2026-10-20
**Severity:** medium (the one-shot ndjson bridge path silently loses `l3sf_refine` results; spec.md never written via the binary)
**Status:** FIXED+MERGED — `ad14eb7`, merge `2859a12` (`mcp-eof-close-race/01`, source-pin regression in `tests/mcp/server.test.ts`, gates 1699/1699, two-axis review clean)

## What happened

Phase B driving the ADR-0028 bridge by piping newline-delimited JSON-RPC into `bin/l3sf-mcp.ts`:

```
{initialize}            → answered
{tools/call l3sf_refine} → missing (no response at all, not even an error envelope)
{tools/call l3sf_to_tickets} → still handled and answered (SpecNotFound, correct)
```

No `id:2` response line ever printed; process exited `0`. Reproduced in isolation: a single `l3sf_refine` request to the binary produces no output, exit 0. Calling the same `createMcpServer({}).handleLine(...)` directly (same workspace, same policy) succeeds and writes `spec.md` (`spec_version: 1.0.0`, `context7_queries: 3` — live network, no web search under `L3SF_POLICY='{"webSearch":false}'`).

## Root cause

`bin/l3sf-mcp.ts:57-61`:

```ts
rl.on("close", () => {
  process.exit(0);
});
```

On stdin EOF the process exits unconditionally, racing the in-flight `handleLine` promise. `l3sf_refine` is the slow call (network round-trips against context7 per external dependency); it loses the race; `null`-cost verbs win it.

## Expected

The close handler must await all pending `handleLine` promises (settled) before exiting. An in-flight call that rejects still emits its typed error envelope (the existing `.catch` path) rather than vanishing.

## Where to look

- `bin/l3sf-mcp.ts` `main()` — collect `handleLine` promises; `rl.on("close")` awaits `Promise.allSettled` then exits.
- Regression home: `tests/mcp/` (same module family as the G-pin). The binary itself has no test harness today — a spawn-based test (`tsx bin/l3sf-mcp.ts` piped two requests, slow second response asserted) or a source-level pin on the close-handler awaiting tracked promises, per the STEP_CEILING precedent for wiring pins.

## Verified correct in this sweep

- Bridge contract away from the transport: refine wrote a parseable spec with provenance; context7 live; policy gate honored (`L3SF_POLICY='{"webSearch":false}'` → `web_searches: 0`, no BraveSearchUnavailable error).
- `l3sf_to_tickets`'s typed `SpecNotFound` refusal when spec.md was absent.
