# Bug: implement step-budget exhaustion surfaces as a schema-parse failure

**Found during:** qa-e2e-l3sf rerun (Phase C3, first live implement dispatch), 2026-10-16
**Component:** `lib/engine/langgraph/typed-tool-loop.ts` (`stopWhen: stepCountIs(40)`) plus the implement dispatch's error mapping
**Severity:** medium (misleading diagnostic; the ticket silently stays at `ready-to-implement`)
**Environment:** `/tmp/qa-todo-app`, `l3sf dispatch 12 --feature=todo-app` with `L3SF_TRACE_TOOL_LOOP=1`, model `Ornith-1.5-35B-A3B-GGUF-Q4_K_M`

## Symptom

On a greenfield target repo the implement loop spent its 40 steps exploring the
environment and writing files, then ended without ever calling `create_commit`:

```
[typed-tool-loop] loop ended: steps=40 commit_calls=0
{"kind":"refused","refusalCode":"DISPATCH_FAILED","message":"dispatch failed: DISPATCH_FAILED — No object generated: response did not match schema."}
```

The ticket stayed at `ready-to-implement`. Nothing in the message says the loop
ran out of steps, and nothing says the cause was a missing commit.

## Root cause

`stopWhen: [stepCountIs(40), …]` (`typed-tool-loop.ts:173`) is a hard ceiling.
When it fires, the loop returns whatever the last model turn produced. That turn
is a mid-plan tool-call turn, not the required flat `implement` envelope, so the
envelope parse fails and the verb reports the parser's complaint. The trace line
that names the real cause (`steps=40 commit_calls=0`) is only emitted when
`L3SF_TRACE_TOOL_LOOP=1`.

A bare greenfield repo makes this likely: the agent's first ~10 steps went to
discovering that `run_tests` splits on `;` and `&&`, that `node --test` needs a
glob, that Node 24 type-stripping needs `import type`, and that untracked files
reject `apply_patch`. None of that is the ticket's work.

## Impact

- A QA or operator run sees "response did not match schema" and debugs the
  envelope schema, not the budget.
- The failure is not distinguishable from a genuinely malformed model response,
  which is the same message.
- No retry, no partial-credit path, and no hint that re-dispatching (with the
  files now on disk) would succeed.

## Repro

`L3SF_TRACE_TOOL_LOOP=1 l3sf dispatch 12 --feature=todo-app` on a greenfield repo →
40 steps, 0 commit calls, `No object generated` refusal. Re-dispatching the same
ticket a second time gets further because the exploratory steps are already
paid.

## Acceptance criteria

- When the tool loop ends because `stepCountIs` fired, the dispatch refusal names
  the budget limit and the step count (e.g. `tool-loop budget exhausted at 40
  steps; no implement envelope produced`), and does not report a schema parse
  failure.
- The trace line `loop ended: steps=… commit_calls=…` is emitted on the normal
  (non-trace) path or is surfaced in the refusal message.
- The schema-parse message is reserved for a loop that finished with a
  malformed envelope while under budget.

## Resolution

