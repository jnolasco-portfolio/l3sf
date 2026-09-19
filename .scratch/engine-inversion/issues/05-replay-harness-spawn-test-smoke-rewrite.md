# 05: Replay harness + spawn lifecycle test + smoke rewrite

**What to build:** The test infrastructure that proves the engine works end-to-end without an LLM in CI, and the rewrite of `tests/smoke/full-workflow-smoke.test.ts` so that the v0 acceptance criterion (one ticket from `needs-triage` to `done` through all six Sub-agents and both human gates with a complete valid `## Audit`) is preserved against the new architecture. After this ticket, `npm test` exercises the full dispatch path with mock opencode, and `npm run smoke` drives a ticket from `needs-triage` to `done` via canned envelopes.

**Blocked by:** 03

**Status:** ready-for-agent

- [ ] `tests/engine/replay-driver.mjs` exists — a node script that reads a JSON script of canned envelopes (env var `REPLAY_SCRIPT`) and, per invocation, emits each envelope inside `<agent_result>` tags on stdout, then exits 0
- [ ] `tests/engine/replay.test.ts` exists — drives `tests/smoke/canned-envelopes/happy-path.json` through `dsf dispatch`, `dsf answer-gate`, etc.; asserts the resulting `Status:` line transitions through the expected states and the `## Audit` history contains the expected event sequence
- [ ] `tests/engine/spawn.test.ts` exists — sets `OPENCODE_BIN` to node scripts in `tests/engine/fixtures/` covering: (a) exit 0 with valid envelope; (b) exit 1 with no envelope; (c) hang with no stdout (idle timeout fires); (d) emit garbage that doesn't match the schema (validation failure); (e) emit multiple `<agent_result>` blocks (last-block-wins). Asserts `DispatchError.code` for each scenario
- [ ] `tests/engine/fixtures/` contains the small node scripts referenced above (each is a 5–15 line standalone node script)
- [ ] `tests/smoke/canned-envelopes/happy-path.json` exists — a JSON array of canned envelopes, one per dispatch, that drives one ticket from `needs-triage` through T02 → T06 → T08 → T11 → T13 → T18 → T20 → T26 → T28, including human-gate answer envelopes for the T06 → T08 step
- [ ] `tests/smoke/full-workflow-smoke.test.ts` is rewritten to invoke `tsx bin/dsf.ts <verb> ...` against the canned envelope fixture; the v0 acceptance criterion still holds (ticket lands at `done`, `## Audit` is complete and valid)
- [ ] `npm run smoke` is updated to run the rewritten smoke test
- [ ] Replay harness runs in CI without an LLM, without a network, and without a running opencode binary (the mock binary IS opencode for the test)
- [ ] `npm test` passes; both new test files plus the rewritten smoke test pass deterministically across runs (no flake from timing — use generous idle timeouts in fixtures)
