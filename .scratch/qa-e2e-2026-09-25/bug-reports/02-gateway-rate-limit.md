# Bug Report: Persistent Gateway Rate Limit Blocking QA Sweep

**Reported:** 2026-09-25T23:22Z  
**Severity:** Critical  
**Status:** Open  

## Summary

The freellmapi gateway (`http://localhost:3001/v1`) has been rate-limited for 20+ minutes during the QA E2E sweep. No model calls can be served.

## Reproduction

```bash
# After ~6 model calls in rapid succession:
curl -s http://localhost:3001/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer freellmapi-..." \
  -d '{"model":"dots3-note-preview","messages":[{"role":"user","content":"hi"}]}'
# Returns: {"error":{"message":"All models exhausted: 1 route checked (1 rate-limited or on cooldown)...",...}}
```

## Observed Behavior

- Rate limit persists for 20+ minutes (far exceeds the ~84s cooldown noted in prior sweeps)
- No other keys/models available (all show `no_key`)
- Raw OpenAI key (`sk-proj-...`) returns `authentication_error`
- Gateway UI accessible but no model routes healthy

## Impact

QA E2E sweep blocked at Phase C (transition coverage). Only deterministic/engine-gated transitions can run.

## Recommendation

1. Investigate freellmapi gateway rate limit configuration
2. Consider per-key rate limits vs per-IP
3. Add retry/backoff with exponential cooling to DSF dispatch
4. Document rate limit behavior in sweep driver notes

## Related

- Bug 01 (model fidelity): `.scratch/qa-e2e-2026-09-25/bug-reports/01-model-fidelity.md`
