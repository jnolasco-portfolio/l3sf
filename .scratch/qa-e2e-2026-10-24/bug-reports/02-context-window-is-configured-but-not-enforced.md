# Bug: `context_window` is configured but never enforced — it is a display value, not a control

**Found during:** qa-e2e-2026-10-24 (root-cause analysis of the dispatch quota failure), 2026-10-24
**Component:** `lib/ai/provider.ts:87,152,182-183,239`
**Severity:** medium
**Environment:** `L3SF_OPENAI_CONTEXT_WINDOW` unset (default 131072), `L3SF_OPENAI_MAX_OUTPUT_TOKENS` unset (default 16384)

## Symptom

`l3sf route` reports a context window:

```
context_window:   131072
max_context_window:262144
context_length:   131072
```

The number appears authoritative. It is not enforced by anything. Three independent layers all read the configured value differently, or not at all:

| Layer | Reads `context_window`? | Behaviour |
|---|---|---|
| `lib/ai/provider.ts` — `resolveOpenAIConfig()` | yes, reads `L3SF_OPENAI_CONTEXT_WINDOW` | stores it in `_openAILimits` |
| `lib/ai/provider.ts` — `getOpenAIContextWindow()` | yes | **no callers outside `model-route.ts`** |
| `lib/ai/model-route.ts` — the route report | yes | **prints it** |
| `lib/engine/opencode-carrier.ts` — the actual dispatch | **no** | never sees the number |
| opencode's own model limit | n/a | comes from the harness's model registry, not from L3SF |

So the configured window is read, stored, and printed — and nothing more. The dispatch's real context limit is whatever the harness's model registry happens to say for the model it resolved.

## Root cause

`_openAILimits` is populated but only ever consumed for display:

```ts
let _openAILimits: { maxOutputTokens: number; contextWindow: number } | undefined;

export function getOpenAIContextWindow(): number {
  return _openAILimits?.contextWindow ?? 131072;
}
```

A repository-wide grep for `contextWindow` outside `provider.ts` and `model-route.ts` returns nothing. `getOpenAIContextWindow()` has no call sites in `lib/engine/` at all.

Two consequences follow.

**The value can drift from the enforced limit without any signal.** After the fix for bug 01 lands, the carrier writes the route's context window into the per-dispatch config's model entry. If that write is not driven by `getOpenAIContextWindow()`, `l3sf route` will print a number the harness does not enforce — the same class of defect as bug 01, one layer down.

**There is no L3SF-side guardrail on a long run's context growth.** ADR-0030 risk 4 retired L3SF's own 24k-character elision policy without a replacement, and `tests/engine/opencode-carrier.test.ts:360` pins that the carrier writes **no** `compaction` block:

```ts
test("carrier: the config sets no compaction policy of its own", () => {
  // ADR-0030 risk 4. The corridor never reached the harness's compaction
  // threshold (peak 83,162 of 131,072 tokens on implement, zero compaction
  // events), so L3SF's own 24k-char elision policy was retired without a
  // replacement. This pins that the carrier writes no override either: if
  // opencode's default changes, that is a visible decision, not a silent one.
  const config = buildOpencodeConfig({...});
  assert.equal("compaction" in config, false);
});
```

The pin is correct as written — L3SF should not invent a compaction policy — but it means the enforced limit comes from the harness's registry, not from L3SF's configuration. The corridor's measurement (peak 83,162 of 131,072 on implement) shows the margin was 36% on the run that got closest. The `implement` role's step ceiling is 150 (`OPENCODE_STEP_CEILING`), roughly double the longest legitimate observation, so a run twice as long as the measured one is within scope and would exceed a 131072-token window with no L3SF-side signal.

## Impact

- **`l3sf route` misreports.** The operator reads `context_window: 131072` and reasonably concludes the dispatch is bounded at 131072 tokens. The bound is whatever the harness registry says for the resolved model — which, per bug 01, may be a model the operator never selected.
- **A long `implement` run can silently exceed the model's real window.** The harness's own compaction is the only line of defence, and L3SF neither configures nor observes it. There is no audit event, no envelope field, and no trace that records a compaction.
- **Silent divergence is the failure shape.** Nothing fails loudly when the configured and enforced windows disagree.

## Fix

**One home: the route's context window is the one the harness enforces.**

1. The carrier writes the resolved route's context window and output limit into the per-dispatch config's model entry (`limit.context` / `limit.output`), sourced from the same resolver `l3sf route` reports. The number the operator sees is the number the harness bounds against.
2. The output limit follows the same path: `getOpenAIOutputLimit()` already resolves a per-role override (`L3SF_OPENAI_MAX_OUTPUT_TOKENS_<ROLE>`), so the per-dispatch model entry carries the role's effective output cap rather than a single global one.
3. `getOpenAIContextWindow()` gains a real consumer, so the value stops being display-only.
4. L3SF stays out of the compaction policy. The `compaction`-block pin stays as it is. What L3SF gains is observability: the enforced window is recorded where the operator can read it, and the harness's own compaction remains the mechanism that fires.

## Acceptance criteria

1. The per-dispatch config's model entry carries `limit.context` equal to the resolved route's context window. The value matches what `l3sf route` reports for the same environment.
2. The per-dispatch config's model entry carries `limit.output` equal to the effective output limit for the dispatched role, including a per-role override when one is set.
3. Given `L3SF_OPENAI_CONTEXT_WINDOW` set to a value other than the default, the per-dispatch config's `limit.context` carries that value.
4. The carrier still writes no `compaction` block. The existing pin at the compaction-policy test continues to pass.
5. A regression test asserts that the context window in the per-dispatch config equals the value the route report prints for the same environment.
6. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

## Links

- `lib/ai/provider.ts:87,152,176,182-183,239`
- `lib/ai/model-route.ts:78,204`
- `lib/engine/opencode-carrier.ts` (`buildOpencodeConfig`)
- `tests/engine/opencode-carrier.test.ts:360-373`
- `docs/adr/0030-opencode-agent-runtime-for-role-loops.md:69-70` (permission model replaces the guard stack)

## Notes

- This bug is **coupled to bug 01** and is fixed by the same change to the per-dispatch config. It is filed separately because it is a distinct contract defect: bug 01 is about *which provider and model* the dispatch reaches; this one is about *what limit the harness enforces* once it gets there. Fixing bug 01 without this one would leave `l3sf route` printing a number the harness ignores.
- The naming is itself a defect surface. `context_window` reads like a control. If the value stays display-only, the name should say so. The fix makes the name true rather than renaming it.
