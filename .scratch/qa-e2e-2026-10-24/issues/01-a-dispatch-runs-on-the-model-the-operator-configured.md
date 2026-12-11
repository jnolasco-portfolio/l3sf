# 01: A dispatch runs on the model the operator configured

**What to build:** An operator who configures L3SF the way the documentation says — one model variable and an OpenAI-compatible endpoint — gets a dispatch on that model at that endpoint. Today the carrier passes no model to the harness unless a second, undocumented variable is set, so the harness picks one itself: on the 2026-10-24 QA E2E sweep, a dispatch configured for a local gateway ran against a hosted provider with a hosted provider's model, and failed on that provider's billing rather than on anything L3SF controls.

This ticket makes the dispatch's route a decision L3SF makes. The carrier resolves the model from L3SF's own route resolution — the same resolution `l3sf route` reports and the same one the configuration guide documents — and always names that model on the harness invocation. The per-dispatch configuration carries a provider entry derived from L3SF's OpenAI-compatible settings, so the dispatch's provider, endpoint and credentials come from L3SF's configuration rather than from the operator's global harness configuration or from ambient environment variables. An operator's stray credential variable can no longer redirect a dispatch, and a local gateway stays local.

When no route resolves, the dispatch refuses before spawning, with a typed error naming the missing configuration. It never falls through to a harness default, because a silent fallback to a hosted provider is the most expensive failure available and it is invisible until the bill arrives.

The harness-native provider id stays available as an explicit override for operators whose provider has no L3SF equivalent. It is an override of the primary mechanism, not a replacement for it: the documented variable is sufficient on its own.

**Source:** `.scratch/qa-e2e-2026-10-24/spec.md` (durable spec)
**Bug reports:** `.scratch/qa-e2e-2026-10-24/bug-reports/01-l3sf-model-does-not-reach-the-carrier.md`

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Given the documented model variable and an OpenAI-compatible endpoint in the environment, and no harness-native override, a dispatch's harness invocation names the resolved route. The model flag is present on every invocation.
- [x] The named model id belongs to a provider the per-dispatch configuration declares. The provider entry carries the configured endpoint and the configured credentials.
- [x] A dispatch under an ambient hosted-provider credential and an ambient hosted-provider base URL still reaches the configured endpoint. The per-dispatch configuration alone determines the route; the operator's global harness configuration is not consulted for it.
- [x] Given no model variable, no configuration file's model field, and no harness-native override, the dispatch refuses with a typed error naming the missing configuration. Nothing is spawned.
- [x] The refusal carries the carrier's existing typed dispatch failure code, and the failure names what the operator must configure.
- [x] Given the harness-native override set, its value is used verbatim as the harness model id, and the translation to L3SF's route vocabulary does not apply.
- [x] The override takes precedence over the documented model variable when both are set.
- [x] The translation between L3SF's route vocabulary and the harness's provider vocabulary is one named, exported function with its own tests, not string surgery at each use site.
- [x] The route report's model, provider and endpoint agree with what the dispatch actually uses, for the same environment.
- [x] A regression test asserts that the harness invocation's argument vector always carries the model flag, and that the flag's value matches the resolved route.
- [x] A regression test asserts that the unresolvable-route case spawns nothing.
- [x] Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Notes for the implementer:**

- The governing ADR states that the role's model comes from the route in `.env` and shows the harness invocation with an unconditional model flag. The current implementation made that flag conditional on a variable the ADR never names. The ADR is the specification here; the implementation drifted from it.
- The harness's provider configuration shape is the reference for the provider entry: an OpenAI-compatible provider package, a base URL, and a model entry. A provider entry in the per-dispatch configuration is honoured by the harness — this was verified directly against the harness before the ticket was written.
- The carrier already has an injectable spawn seam used by existing tests to assert on the argument vector and the environment. Use it; do not add a new seam.
- The per-dispatch configuration builder is called directly by existing tests. Use it for the configuration-shape assertions.
- Do not add a compaction policy. A separate ticket covers the limits that travel with the route; this ticket is about which provider and model the dispatch reaches.

## Audit

### Reconcile (2026-10-29)

Implemented in `main`; verified against the current tree (no commit message names this ticket).
