# Bug: three test-file type errors break `npm run typecheck` on main

**Found during:** qa-e2e-l3sf (Phase E/F), 2026-10-16
**Severity:** medium
**Environment:** `npm run typecheck` (`tsc --noEmit`)

## Symptom

With `lib/engine/verbs/dispatch.ts` fixed (bug 04), `tsc --noEmit` still reports three errors, all in test files:

```
tests/engine/langgraph/refine-prompt-context.test.ts(142,85): error TS2322:
  Type '{ inputTokens: { total: number; }; outputTokens: { total: number; }; }'
  is not assignable to type '{ inputTokens: { total: 1; }; outputTokens: { total: 1; }; }'.

tests/engine/langgraph/refine-prompt-context.test.ts(255,103): error TS2339:
  Property 'issues' does not exist on type 'RefineSpecParseResult'.

tests/engine/seams/repository.test.ts(31,9): error TS2739:
  Type '{ path: string; createBranch(...): ...; merge(...): ...; }' is missing the
  following properties from type 'Repository': branchExists, isAncestor
```

## Root causes

1. **refine-prompt-context.test.ts:142.** The `ReadableStream` generic declares `usage?: { inputTokens: { total: 1 }; outputTokens: { total: 1 } }` (literal `1`), while the `usage` value in scope is `{ total: number }`. The literal `1` is over-narrow.
2. **refine-prompt-context.test.ts:255.** `assert.equal(parsed.ok, true, ...)` narrows `parsed` to the `{ ok: true; spec }` branch, but the failure message dereferences `parsed.issues`, which exists only on the `{ ok: false; issues }` branch.
3. **repository.test.ts:31.** The `Repository` seam interface grew `branchExists` and `isAncestor` methods; this hand-rolled stub was not updated.

## Fix

- Widen the stream's `usage` generic to `total: number` (or cast the enqueued value).
- Capture the issues before asserting: `const issues = parsed.ok ? [] : parsed.issues;` and use `issues` in the message.
- Add `branchExists` and `isAncestor` stubs to the `Repository` literal.

## Acceptance criteria

- `tsc --noEmit` exits 0.
- `tests/engine/langgraph/refine-prompt-context.test.ts` and `tests/engine/seams/repository.test.ts` still pass.

## Links
- `tests/engine/langgraph/refine-prompt-context.test.ts:136,142,255`
- `tests/engine/seams/repository.test.ts:31`
- `lib/engine/seams/repository.ts:53,57`
