# Bug: Gateway ECONNRESET during implement dispatch

**Found during:** qa-e2e-2026-10-25 (Phase C3 implement), 2026-10-25
**Component:** lemonade gateway + DSF carrier
**Severity:** high
**Status:** Reported

## Symptom

During T11 implement dispatch, the lemonade gateway drops the connection with `ECONNRESET`:

```
dispatch(implement): ENVELOPE_NOT_SUBMITTED — the implement run ended without submit_envelope (exit 1, 2 steps, 4 tool calls, errors: Transport: ECONNRESET: The socket connection was closed unexpectedly. For more information, pass `verbose: true` in the second argument to fetch())
```

The implement role starts successfully (bridge connects), makes 2-4 tool calls, then the gateway resets the connection before the response is received.

## Root cause

The lemonade gateway (llamacpp with `-np 1`) processes only one request at a time. When multiple DSF dispatches run concurrently or when the implement role makes rapid sequential tool calls, the gateway becomes overloaded and drops connections.

Additionally, accumulated stale `dsf-mcp.ts` and `opencode serve` processes from previous sweeps consume resources and interfere with new bridge connections.

## Impact

- T11 implement cannot complete reliably
- Full QA sweeps cannot be completed end-to-end
- Manual intervention required between dispatches

## Workaround

1. Clear all stale processes before each dispatch:
   ```bash
   pkill -9 -f "dsf-mcp" 2>/dev/null
   pkill -9 -f "opencode serve" 2>/dev/null
   pkill -9 -f "dsf dispatch" 2>/dev/null
   sleep 3
   ```
2. Increase timeouts:
   ```bash
   export DSF_BRIDGE_READY_TIMEOUT_MS=600000
   export DSF_OPENAI_TIMEOUT_MS=600000
   ```
3. Run dispatches sequentially with long delays between them

## Fix options

1. Add connection retry logic with exponential backoff in the carrier
2. Add gateway health check before dispatch
3. Reduce concurrent bridge processes
4. Improve gateway resource management (increase -np, add request queue)

## Acceptance criteria

1. Implement dispatch completes without ECONNRESET under normal load
2. Gateway health check prevents dispatches to unavailable backends
3. Connection retry logic handles transient failures
