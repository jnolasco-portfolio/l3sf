## Problem Statement

An operator configures L3SF the way the documentation says — sets `L3SF_MODEL` and `L3SF_OPENAI_BASE_URL` — and confirms the route with `l3sf route`, which prints the model, the provider and the endpoint. Then they run a dispatch and it fails against a provider they never configured, at a price they never agreed to.

That is what happened during the 2026-10-24 QA E2E sweep. The first live dispatch of the triage role returned:

```
ENVELOPE_NOT_SUBMITTED — the triage run ended without submit_envelope (exit 1, 0 steps, 0 tool calls, errors: This request requires more credits, or fewer max_tokens. You requested up to 256000 tokens, but can only afford 251876. To increase, visit https://openrouter.ai/settings/credits and add more credits)
```

The error names `openrouter.ai`. The sweep was pointed at a local lemonade gateway with a 131072-token context window. The dispatch never reached lemonade. It reached a hosted provider, with a hosted provider's model, on the operator's ambient credentials.

The cause is that L3SF has two model-selection vocabularies that do not meet. `L3SF_MODEL` selects the route that `l3sf route` reports and that `resolveModelId` resolves. `L3SF_OPENCODE_MODEL` selects the model the opencode carrier actually spawns. Nothing bridges them, and the carrier treats the second as optional — so when only the documented variable is set, the carrier spawns with no model named at all and lets the harness pick one. The harness picks from the operator's global opencode configuration and the ambient environment, which on this host meant OpenRouter.

Two further failures share that root:

- The per-dispatch configuration the carrier writes contains only an MCP block. It names no provider and no model, so the dispatch's route is decided entirely outside L3SF, by whatever the harness finds in the operator's global configuration and shell environment. Ambient credentials such as `OPENROUTER_API_KEY` are live in that path with no gate.
- The context window L3SF reads, stores, and prints through `l3sf route` is enforced by nothing. The carrier never sees it. The real bound on a dispatch's context is whatever the harness's model registry says about the model the harness picked — which, per the defect above, may be a model the operator never selected.

The net effect is that L3SF's reported route and L3SF's executed route can be entirely different, and the operator has no way to learn that from anything except a crash from the wrong provider.

## Solution

A dispatch runs on the route the operator configured, and the route L3SF reports is the route L3SF enforces.

The carrier resolves the model from L3SF's own configuration — the same resolver `l3sf route` reports — and always names that model on the harness invocation. The per-dispatch configuration carries a provider entry derived from L3SF's OpenAI-compatible settings, so the dispatch's route is determined by L3SF's configuration rather than by the harness's defaults or the operator's ambient environment. The context window and output limit travel with the route into the same per-dispatch configuration, so the number the operator reads from `l3sf route` is the number the harness bounds the dispatch against.

When L3SF cannot resolve a route, the dispatch refuses with a typed error naming the missing configuration. It never falls through to a default provider, because a silent fallback to a hosted provider is the most expensive available failure.

`L3SF_OPENCODE_MODEL` remains available as an explicit override for operators who want to name a harness-native provider id directly. It is an override, not the primary mechanism: the documented `L3SF_MODEL` is sufficient on its own.

## User Stories

1. As an operator, I want a dispatch to run on the model I configured, so that the work is reproducible and I know what is running.
2. As an operator, I want `l3sf route` and the dispatch's actual behaviour to agree, so that the route report is trustworthy as documentation.
3. As an operator, I want a dispatch to never silently fall through to a provider I did not configure, so that I do not incur unexpected cost.
4. As an operator, I want a dispatch to refuse with a named error when the model cannot be resolved, so that the failure tells me what to configure.
5. As an operator, I want the configured context window to be the window the harness enforces, so that a long run is bounded the way I configured it.
6. As an operator, I want the configured output limit to be the limit the harness enforces, so that a role's output cap is not silently different from what I set.
7. As an operator, I want a per-role output limit override to reach the harness, so that a heavy role can have more headroom than the global cap.
8. As an operator, I want my ambient environment to be irrelevant to which provider a dispatch reaches, so that a stray credential variable cannot redirect my work.
9. As an operator, I want the L3SF-configured endpoint to be the one the request reaches, so that a local gateway stays local.
10. As an operator configuring L3SF for the first time, I want one documented variable to be sufficient, so that I do not have to discover a second, undocumented one.
11. As a maintainer, I want the harness invocation to always name a model, so that a dispatch can never resolve to a harness default.
12. As a maintainer, I want the per-dispatch configuration to fully determine the route, so that the carrier's behaviour does not depend on the operator's global configuration.
13. As a maintainer, I want the context window read from configuration to have a real consumer, so that it stops being a display-only value.
14. As a maintainer, I want a regression test that fails when the harness invocation omits the model, so that this defect cannot return silently.
15. As a maintainer, I want a regression test that fails when the per-dispatch configuration's limits drift from the route report, so that the report cannot lie.
16. As a maintainer, I want L3SF to remain out of the harness's compaction policy, so that one component owns context reduction.
17. As a maintainer, I want the documented model variable and the harness-facing variable to have a defined relationship, so that a reader of the documentation can predict the behaviour.
18. As a maintainer reviewing a dispatch failure, I want the error to name the provider and model that were actually used, so that the diagnosis does not require reading the harness's logs.
19. As a QA engineer running an E2E sweep, I want the sweep's documented configuration to be sufficient to produce live dispatches, so that a sweep measures the engine rather than the harness's defaults.
20. As a QA engineer, I want the per-dispatch configuration to be readable, so that a sweep report can show what the dispatch was actually pointed at.

## Implementation Decisions

1. **The carrier resolves the model; the harness is told, not asked.** The carrier derives the harness-facing model id from L3SF's own route resolution — the `L3SF_MODEL` environment variable and the `l3sf.config.json` model field, following the existing resolution precedence — and always passes it on the harness invocation. The harness's model selection is never left to a default.

2. **The explicit harness-native override is retained as an override.** `L3SF_OPENCODE_MODEL` names a harness-native provider-scoped model id and takes precedence when set. It exists for operators whose harness provider id has no L3SF equivalent. It is documented as an override of the primary mechanism, not as the primary mechanism.

3. **The two vocabularies are translated, not conflated.** L3SF's route vocabulary and the harness's provider vocabulary differ. The translation is explicit and lives with the carrier: L3SF's OpenAI-compatible provider and the harness's OpenAI-compatible provider package are paired, and the L3SF-configured endpoint and credentials become that provider's settings. The mapping is a named, tested function rather than string surgery at each use site.

4. **The per-dispatch configuration determines the route.** The carrier writes a provider entry into the per-dispatch configuration, derived from L3SF's OpenAI-compatible settings, alongside the MCP block that is already there. The dispatch's provider, endpoint, credentials, context window and output limit are all L3SF's to decide. The operator's global harness configuration and ambient credentials are not consulted for the route.

5. **The configuration's model entry carries the route's limits.** The provider entry's model carries the resolved context window and the effective output limit for the dispatched role, so the harness bounds the dispatch against the same numbers the route report prints.

6. **The per-role output limit override reaches the harness.** The output limit resolver already honours a per-role override ahead of the global setting. The per-dispatch configuration carries the role's effective value, so a heavy role gets the headroom it was configured for.

7. **An unresolvable route is a typed refusal.** When neither the override nor the primary configuration resolves a model, the dispatch refuses before spawning, with an error naming the missing configuration. The refusal is one of the dispatch primitive's existing typed failure codes.

8. **L3SF does not own compaction.** The harness's compaction remains the mechanism that reduces a long run's context. L3SF writes no compaction policy, and the existing pin that asserts the absence of one stays in force. What L3SF gains from this change is that the harness's compaction threshold is derived from L3SF's configured context window, because that window now travels in the per-dispatch configuration.

9. **The route report and the dispatch read the same source.** The route report's values and the per-dispatch configuration's values come from one resolver. A change to the resolver changes both, so they cannot drift.

10. **The documentation names the relationship between the variables.** The configuration guide states that the documented model variable is sufficient, names the override's role, and states the precedence. The E2E QA skill's configuration table names the same variables, so a sweep operator's documented configuration produces live dispatches.

## Testing Decisions

1. **A good test asserts observable behaviour at the highest seam that carries it.** The carrier's two observable surfaces are the configuration it writes and the invocation it spawns. Both are already reachable through existing test seams — the configuration builder is called directly in the carrier's test file, and the spawned invocation is captured through the carrier's injectable spawn seam, which existing tests use to assert on the argument vector and the environment. New tests use those seams; they do not introduce a new one.

2. **The module under test is the carrier, not the harness.** No test spawns a real harness process. The carrier's tests assert on the configuration object and the argument vector. The harness's own behaviour — that it honours a provider entry, that it routes to the configured endpoint — is the harness's contract, not L3SF's, and is out of scope for L3SF's unit tests.

3. **The primary assertion is the invocation, not the configuration.** The defect was that the invocation named no model. A test that only inspects the configuration would have passed against the broken code. The assertion is that the argument vector always carries the model flag and that its value is the resolved route.

4. **The absence-of-fallback case is asserted directly.** A test with no model configured and no override asserts a typed refusal and asserts that nothing was spawned. The spawn seam records whether it was called, so "did not silently fall through" is directly observable rather than inferred from an error message.

5. **The override case is asserted separately from the primary case.** A test with the override set asserts that the override's value is used verbatim, because the override's whole purpose is to bypass translation.

6. **Drift between the report and the configuration is asserted.** A test asserts that the context window in the per-dispatch configuration equals the value the route report prints for the same environment. This is the assertion that would have caught the second defect.

7. **Prior art.** The carrier's existing test file is the prior art for configuration-shape assertions and for argument-vector assertions through the spawn seam. The route report's own test is the prior art for reading the resolved route's values under a controlled environment. The configuration-provider assertions follow the pattern the harness's own provider configuration establishes.

8. **No test requires network access.** The provider's endpoint and credentials are configuration values carried into the configuration object; asserting on them is asserting on data, not on a request.

## Out of Scope

- **The harness's own model selection and default choice.** L3SF names the model; which model the harness would have chosen by default is not L3SF's concern and is not changed here.
- **The harness's compaction policy and implementation.** L3SF stays out of it. What changes is only that the threshold the harness applies derives from the window L3SF configures.
- **The native, non-carrier dispatch path.** It no longer serves role dispatches; the carrier is the sole path for the roles with a model loop.
- **Model-registry content.** The mapping between L3SF's route vocabulary and the harness's provider vocabulary covers the OpenAI-compatible provider that L3SF's own configuration already wires. Extending it to other providers is a separate change.
- **Provider credentials management.** L3SF passes the credentials it is configured with. Storing, rotating, or scoping them is out of scope.
- **Cost accounting and quota reporting.** Whether a dispatch spends real money on a hosted provider is a consequence of the route, and this change makes the route predictable; it does not add a cost meter.
- **The sweep's own report and the bug-track tickets.** Those are the QA track's artifacts. This spec covers the engine defect they surface.

## Further Notes

**Coupling.** The two defects are fixed by one change to the per-dispatch configuration and are filed separately because they are distinct contracts: the first is about *which* provider and model the dispatch reaches, the second is about *what limit* the harness enforces once it gets there. Fixing only the first leaves the route report printing a number the harness ignores.

**Evidence that the carrier works when the model is named.** Every successful dispatch recorded in the harness's log carries the model flag, and the flag always names the local gateway's provider. The failing sweep's invocations carry no flag. The failure is the absence of the flag, not a defect in the flag's handling.

**The documentation gap that hid this.** The E2E QA skill's configuration table names the documented model variable and the OpenAI-compatible endpoint variables, and does not name the harness-facing override. An operator following the sweep's documented configuration exactly produced a sweep with no live dispatches. The documentation pass is part of the fix, not a follow-up.

**A note on the harness's own store.** During the diagnosis, the failing dispatch's model and provider were read from the harness's local store rather than inferred from the error text. The error's token figure matched neither L3SF's configured window nor the gateway's maximum window, which was the signal that the request had not gone to the configured endpoint at all. A future sweep that reads the harness's store will find the same evidence.

**Interaction with the QA skill's own defects.** The E2E QA skill documents that the E2E sweep's configuration comes from a gitignored file at the engine's home. That file sets the documented model variable and the endpoint variables, and does not set the harness-facing override. This change makes that file sufficient.
