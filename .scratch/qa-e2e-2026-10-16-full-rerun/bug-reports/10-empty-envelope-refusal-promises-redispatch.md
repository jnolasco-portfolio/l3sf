# 10: DISPATCH_REJECTED claims "re-dispatching with corrective prompt" but never re-dispatches

**Severity:** Low (reliability / misleading operator surface)
**Phase surfaced:** C5, `/tmp/qa-todo-app` ticket 12 review dispatch, sweep `qa-e2e-2026-10-16-full-rerun`
**Date:** 2026-10-17

## Symptom

A review dispatch on ticket 12 (model `Ornith-1.5-35B-A3B-GGUF-Q4_K_M` on a
local OpenAI-compatible endpoint) refused with:

```
{"kind":"refused","refusalCode":"DISPATCH_REJECTED","message":"agent_result.proposed_state
is null or empty: re-dispatching with corrective prompt"}
```

The verb returned to the shell; no corrective re-dispatch ran — the operator
had to invoke `l3sf dispatch` again manually, and the retry succeeded
(`T17` later, after a second retry, `T18`).

A related one-off on the implement path refused with
`stale observation: ticket is in state 'ready-to-implement' but
agent_result.current_state_observed is 'ready-to-spec'` immediately after a
successful `answer-gate`; a manual retry succeeded.

## Expected

Either the verb performs the corrective re-dispatch its message announces
(capture the failed envelope, re-spawn with the validation failure appended,
bounded retry), or the message states the actual behavior ("re-run the
dispatch manually; the failing agent_result was discarded").

## Actual

Message announces an action that does not occur; empty-envelope flaps surface
as DISPATCH_REJECTED with misleading guidance.

## Impact

Every wrapper driving the engine (cron `tick`/`drive`, `--until` loops)
assumes the verb's own message is true — announced-but-absent re-dispatch
behavior turns a self-healing path into a false refusal.
