# 16: Smoke-test rewrite to the harness flow

The v0 acceptance criterion (`CONTEXT.md`'s "v0 acceptance criterion" + `tests/smoke/README.md`) currently describes a copy-paste bundle smoke test. The harness flow rewrites it: "on a fresh `git clone` of an upstream project, with DSF installed once on the factory machine, `dsf run --prompt` drives one ticket from `needs-triage` to `done` through all six Sub-agents and both human gates, and the final ticket must carry a complete, valid `## Audit` history."

**What to build:** `tests/smoke/` is rewritten: `dsf-workflow.ts` builds a fresh target repo (no `.opencode/` copies), seeds one ticket at `Status: needs-triage`, and exercises the full needs-triage → done path through the canned-envelope replay driver standing in for the LLM (driven by `OPENCODE_BIN`). The acceptance criterion in `CONTEXT.md` and `tests/smoke/README.md` is updated to match. The harness-driven smoke is LLM-independent (replay driver emits canned envelopes) and CI-stable.

**Blocked by:** 11, 12 (the canonical end-to-end run needs the harness verbs and the dispatch primitive's env surface)

**Status:** ready-for-agent

- [ ] `tests/smoke/full-workflow-smoke.test.ts` is rewritten to drive `dsf run --prompt --repo=<bare-tmp>` (or, by composition, `dsf intake` + `dsf dispatch` + `dsf answer-gate` against a bare target repo).
- [ ] The smoke test does NOT preload `.opencode/{agents,skills}/dsf-*` into the target; the harness flow is the only path.
- [ ] The canned-envelope replay driver (`OPENCODE_BIN` pointing at `replay-driver.mjs` + a fresh ticket-script JSON) drives all six sub-agents + both human gates.
- [ ] The test asserts the final ticket lands at `done` with a complete valid `## Audit` history.
- [ ] `tests/smoke/README.md` is updated to describe the harness-flow acceptance criterion.
- [ ] The v0 acceptance line in `CONTEXT.md` is updated to match.
- [ ] The test is runnable as `npm run smoke` and passes on a clean machine.

## Audit
