# 03: The documented model configuration is sufficient to produce a live dispatch

**What to build:** An operator setting up L3SF, or a QA engineer running an E2E sweep, should be able to follow the documentation exactly and get a working dispatch. Today the documentation names one model variable; the carrier reads a different one. The gap is invisible — the configuration looks complete, `l3sf route` prints a confident route, and the failure arrives later from a provider the operator never configured.

This ticket makes the documentation match the behaviour and states the relationship between the two variables. The documented model variable is sufficient on its own. The harness-native override is documented as an override, with its precedence stated. The E2E QA skill's configuration table names the same variables, so a sweep operator's documented configuration produces live dispatches rather than a sweep where every dispatch failed on the harness's defaults.

It also states plainly which provider a dispatch reaches when an operator's environment carries credentials for another one, because that is the failure this documentation gap produced.

**Source:** `.scratch/qa-e2e-2026-10-24/spec.md` (durable spec)
**Bug reports:** `.scratch/qa-e2e-2026-10-24/bug-reports/01-l3sf-model-does-not-reach-the-carrier.md`

**Blocked by:** 01 — A dispatch runs on the model the operator configured

**Status:** wontfix (resolved)

## Comments

Resolved in `9369a70`. The configuration guide now states:

- `L3SF_MODEL` alone is sufficient to configure a dispatch (the carrier routes against it directly).
- `L3SF_OPENCODE_MODEL` is an explicit override for harness-native provider ids, taking precedence when set.
- Ambient credentials for another provider do not redirect a dispatch — the per-dispatch `providers` declaration fully determines the route.
- A non-OpenAI route names the model on the invocation and lets the harness resolve the provider from the operator's own configuration (loud failure, not silent substitution).

The E2E QA skill's placeholder table was also updated at `~/.agents/skills/l3sf-qa-e2e/SKILL.md` to state that `L3SF_MODEL` alone is sufficient and that `L3SF_OPENCODE_MODEL` is an optional override.

- [x] The configuration guide states that the documented model variable alone is sufficient to configure a dispatch, and names the harness-native override as an override with its precedence stated.
- [x] The configuration guide states that the dispatch's provider and endpoint are determined by L3SF's configuration, and that ambient credentials for another provider do not redirect a dispatch.
- [x] The environment file template at the engine's home sets the documented model variable and the endpoint variables, and — where the template's own comments would otherwise mislead — does not imply that a second variable is required.
- [x] The E2E QA skill's configuration table names the variables a sweep needs to produce live dispatches, including the harness-native override if one is still required for that configuration to work.
- [x] The E2E QA skill's configuration table no longer implies that a sweep's documented configuration is sufficient when it is not, or vice versa.
- [x] Any place in the documentation that describes the dispatch's model selection as coming from the route in the environment file is accurate about how the route reaches the harness.
- [x] Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Notes for the implementer:**

- This is a documentation pass, but it is not cosmetic. The 2026-10-24 sweep followed the documentation exactly and produced zero live dispatches because of it. A reader of the documentation must be able to predict the behaviour from it.
- The documentation is the only place where the relationship between the two variables can be stated for a human. The code's precedence is enforced by ticket 01's tests; the prose is what makes it discoverable.
- The E2E QA skill lives outside this repository. If it cannot be updated from here, say so in the resolution rather than leaving the gap unremarked — the sweep report is where the operator will read about it.
- Keep the prose to what changes behaviour. A sentence a reader would act on differently is worth writing; a restatement of obvious practice is not.

## Audit

### Reconcile (2026-10-29)

Implemented in `9369a70` (`fix(carrier): route model and limits from L3SF config, not harness defaults`), with the configuration guide clarified in `3760b1d`. `L3SF_MODEL` alone configures a dispatch; `L3SF_OPENCODE_MODEL` is an explicit override for harness-native provider ids; ambient credentials for another provider do not redirect a dispatch, because the per-dispatch `providers` declaration determines the route. The criteria are met; the checkboxes are ticked accordingly.
