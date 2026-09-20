# Bug report: ENVELOPE_MALFORMED_JSON when the worker wraps the envelope in markdown/prose

## Summary

During the 2026-09-20 E2E re-run, Phase B intake of ticket 03 fails with:

```
INTAKE_DISPATCH_REFUSED — dispatch failed: ENVELOPE_EXTRACTION_FAILED — dispatch(triage): ENVELOPE_EXTRACTION_FAILED — JSON.parse failed: formatted text with XML-like tags detected, expected JSON; stderr: ...
```

`extractEnvelope` found a `</agent_result>` closing tag, but the content between the tags was not valid JSON and `tryXmlToJson` returned null. A same-prompt re-run on the same ticket produced valid JSON (confirmed via manual opencode run + `extractEnvelope` replay), so this is a stochastic LLM-emission defect: the worker sometimes wraps the envelope object in a markdown code fence (```` ```json ... ``` ````) or other prose inside the `<agent_result>` tags.

## Steps to reproduce

Run `bash /tmp/capstone-todo/e2e/dsf-e2e.sh` repeatedly; intake of some ticket intermittently fails with `ENVELOPE_MALFORMED_JSON`.

## Expected behavior

`extractEnvelope` should do a best-effort repair before failing:
1. Strip a surrounding markdown code fence (```` ```json ```` / ```` ``` ````) from the raw content.
2. Isolate the outermost `{ ... }` object (first `{` to last `}`) if the raw is valid JSON plus noise.
3. Drop trailing commas before a closing brace/array (a common LLM typo).

Only if all repair attempts fail should `ENVELOPE_MALFORMED_JSON` be returned.

## Observed behavior

`ENVELOPE_MALFORMED_JSON` returned whenever the content between the tags isn't parseable as-is, even when the real object is recoverable by fence-stripping / brace-isolation.

## Root cause

`lib/engine/envelope.ts:771-788` — direct `JSON.parse(raw)` only; fallback `tryXmlToJson` handles XML-like tags but not code fences, no reparative passes.

## Suggested fix

Add a `tryRepairJson(raw)` helper called when direct parse fails: fence-strip → brace-isolate → trailing-comma removal. Each step re-attempts `JSON.parse`. Only return malformed when all fail. Add regression tests for fence-wrapped, prose-prefixed, and trailing-comma inputs.

## Source location

- `lib/engine/envelope.ts:771-788` — the malformed-JSON branch
- `lib/engine/envelope.ts:615-711` — `tryXmlToJson` (existing fallback)