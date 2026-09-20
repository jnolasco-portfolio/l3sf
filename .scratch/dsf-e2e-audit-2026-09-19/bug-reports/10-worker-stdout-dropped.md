# Bug report: worker stdout is dropped on extraction failure, hiding the malformed emission

## Summary

When `dispatch` cannot extract an envelope (E2E 2026-09-20: intake 03 fails with
`ENVELOPE_EXTRACTION_FAILED — JSON.parse failed: formatted text with XML-like
tags detected, expected JSON`), the error surfaces only the reason and a
400-char `stderr` tail (`lib/engine/dispatch.ts:331-344`). The worker's
`stdout` — which contains the actual `<agent_result>...</agent_result>`
emission that failed to parse — is discarded after the failed
`extractEnvelope(result.stdout)` call. Every subsequent attempt to diagnose the
stochastic malformed emissions must re-run the model and hope to catch a bad
one.

The two `stderr` tails observed in E2E failures are the opencode tool-list
banner, which does not explain why the JSON within `<agent_result>` failed to
parse (truncation under openrouter free-tier cooldown is the lead hypothesis).

## Steps to reproduce

Run `bash /tmp/capstone-todo/e2e/dsf-e2e.sh` until an intake fails with
`ENVELOPE_EXTRACTION_FAILED`; the invocation's `*.stderr` line contains reason +
tools banner and nothing about the envelope content. The `*.stdout` file is
empty.

## Expected behavior

On an extraction/validation failure the dispatch error should include a bounded
tail of the worker's `stdout` (alongside the existing stderr tail) so the
malformed envelope region near `</agent_result>` is visible in the failure
message. Ideally the raw `stdout` would also be archived to a file for full
forensics.

## Observed behavior

Worker stdout is inaccessible after the failure.

## Root cause

`lib/engine/dispatch.ts:326-331` — `extractEnvelope(result.stdout)` result is
checked and the envelope consumed or the error thrown, but `result.stdout` is
not appended to the thrown `DispatchError` reason (unlike stderr via
`stderrTailSuffix` at line 343).

## Suggested fix

Add a `stdoutTailSuffix` mirroring `stderrTailSuffix` (append last ~400 chars of
`result.stdout` to the extraction-failure reason), and optionally write the full
`stdout` next to the invocation log when extraction fails.

## Source location

- `lib/engine/dispatch.ts:326-344` — extraction failure path + stderr suffix