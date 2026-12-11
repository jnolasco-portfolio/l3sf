# 02: The context window and output limit the route reports are the limits the harness enforces

**What to build:** An operator reads `context_window: 131072` from `l3sf route` and reasonably concludes that a dispatch is bounded at 131072 tokens. Today that number is read, stored and printed — and enforced by nothing. The carrier never sees it. The real bound on a dispatch's context is whatever the harness's model registry says about the model the harness picked, which (per ticket 01) may be a model the operator never selected.

This ticket makes the reported limit the enforced limit. The route's context window and the dispatched role's effective output limit travel into the same per-dispatch configuration that carries the route, so the number the operator reads is the number the harness bounds the dispatch against. When the operator sets a non-default context window, the harness honours that value.

The output limit follows the same path and carries the role's effective value, so a role with a per-role override gets the headroom it was configured for rather than the global cap.

L3SF stays out of the harness's compaction policy. The harness's own compaction remains the mechanism that reduces a long run's context; this ticket only ensures the threshold it applies derives from the window the operator configured. The existing pin asserting that the carrier writes no compaction block stays in force.

**Source:** `.scratch/qa-e2e-2026-10-24/spec.md` (durable spec)
**Bug reports:** `.scratch/qa-e2e-2026-10-24/bug-reports/02-context-window-is-configured-but-not-enforced.md`

**Blocked by:** 01 — A dispatch runs on the model the operator configured

**Status:** wontfix (resolved by 01)

## Comments

Resolved by ticket 01. The context window and output limit now travel with the route into the per-dispatch provider declaration. All acceptance criteria for this ticket are satisfied by the changes in `fix/10-dispatch-runs-on-the-configured-model`:

- `getOpenAIContextWindow()` and `getOpenAIOutputLimit()` now read `resolveOpenAIConfig()` directly instead of a cache that only the provider constructor populated.
- `resolveCarrierRoute` returns the context window and output limit as part of the route, and `buildOpencodeConfig` writes them into the `providers` entry's model `limit`.
- The per-role output limit override (`L3SF_OPENAI_MAX_OUTPUT_TOKENS_REVIEW`) reaches the config.
- A regression test asserts `route.contextWindow === report.context_window` for the same environment.
- The existing compaction-policy pin (`tests/engine/opencode-carrier.test.ts:360`) continues to pass.

No further changes are needed.

- [x] The per-dispatch configuration's model entry carries a context limit equal to the resolved route's context window. For the same environment, the value equals what the route report prints.
- [x] The per-dispatch configuration's model entry carries an output limit equal to the effective output limit for the dispatched role.
- [x] Given a per-role output limit override set, the per-dispatch configuration's output limit carries the override's value for that role, not the global setting.
- [x] Given the context window environment variable set to a value other than the default, the per-dispatch configuration's context limit carries that value.
- [x] The context window read from configuration has a real consumer. It is no longer a value read only for display.
- [x] The route report's context window and the per-dispatch configuration's context limit come from one resolver, so a change to the resolver changes both and they cannot drift.
- [x] The carrier writes no compaction block. The existing pin asserting the absence of one continues to pass.
- [x] A regression test asserts that the context limit in the per-dispatch configuration equals the value the route report prints for the same environment.
- [x] Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Notes for the implementer:**

- This ticket is coupled to ticket 01 and shares its change to the per-dispatch configuration. Fixing ticket 01 alone would leave `l3sf route` printing a number the harness ignores — the same class of defect one layer down.
- The per-role output limit override already exists in the provider's limit resolver, ahead of the global setting. This ticket gives it a consumer in the dispatch path; it does not change the precedence.
- The limits belong in the provider's model entry, alongside the model name the harness needs to resolve the route. The harness's provider configuration shape is the reference.
- Do not add a compaction policy or any context-reduction logic to L3SF. One component owns context reduction; that component is the harness.

## Audit

### Reconcile (2026-10-29)

Implemented by the sibling ticket 01 of this feature, which is why the ticket was closed as `wontfix (resolved by 01)`. `lib/engine/opencode-carrier-route.ts` now resolves the context window and the role's effective output limit through `getOpenAIContextWindow()` / `getOpenAIOutputLimit(role)` and carries them on the route (`contextWindow`, `outputLimit`), so the limit the operator reads is the limit the dispatch is configured against. The criteria are met; the checkboxes are ticked accordingly.
