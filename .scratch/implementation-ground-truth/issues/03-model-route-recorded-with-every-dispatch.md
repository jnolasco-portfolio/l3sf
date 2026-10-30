# The model route is recorded with every dispatch, and the operator can read it

**Status:** done

**Source:** `/home/jnolasco/.opencode/plan/implementation-workflow-stability.md` (durable plan, Phase 1)

**Blocked by:** None

**What to build:** Every dispatch's audit event names the model that produced it, and a `dsf route` verb prints the active model route — the model, the endpoint, and the serving recipe — as a block an operator can paste into a sweep report.

**Live evidence (2026-10-20, the sweep `qa-e2e-quick-2026-10-20-ling`):** the model route lived in `.env`, which is gitignored, and the sweep edited it ad hoc between rounds. The `.env` in the repo carries a comment block naming the route, but the comment is a human note, not a record: the sweep's `REPORT.md` states the route in prose, and two rounds ran against routes the report never named.

That made every sweep-to-sweep comparison ambiguous. The report's own conclusion — "each failure it hit was a specific gap in the prompt or the engine, not model noise" — is an inference nobody can check, because nothing in the repo records which model produced which dispatch. The route is also more than a model id: the same checkpoint served at a different quantization, or with the reasoning budget changed, is a different measurement, and none of that is visible either.

**Root shape:** the engine resolves the model per role from `DSF_MODEL` and the config file, and the resolved id goes no further than the provider factory. The audit trail names the role (`actor_id: "dsf-implement"`) and never the model. The serving recipe — quantization, context size, reasoning budget — lives on the model server, and the engine never asks.

**Acceptance criteria:**

1. The audit trail names the model that produced the dispatch. The field is optional, so an event written before this change still parses.
2. The model recorded is the model the dispatch actually used, resolved the same way the provider resolves it for that role.
3. A dispatch that ran against a replay cassette does not claim a model it did not use.
4. A `dsf route` verb prints the active route: the model id, the provider, the endpoint, the output-token cap, the context window, and the request timeout.
5. When the endpoint is reachable, the route also reports the serving recipe the server advertises: the checkpoint, the quantization, the context size, and the reasoning configuration.
6. The route report is machine-readable as JSON and stable enough to paste into a report.
7. An unreachable endpoint is not an error. The route report says so and still reports the client-side configuration.
8. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The route report reflects the configuration at the moment it is run. A sweep that changes the route mid-run needs one report per route.
- The serving recipe is read from the server's advertised model list. A server that does not advertise one yields the client-side route and a note that the recipe was unavailable.
- The audit trail records the model id, not the serving recipe. A dispatch's recipe is recoverable only from the route report taken around the same time.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `c3f7729` (fix(engine): the model route is recorded with every dispatch, and the operator can read it (implementation-ground-truth/03)). The acceptance criteria were verified against the current tree.
