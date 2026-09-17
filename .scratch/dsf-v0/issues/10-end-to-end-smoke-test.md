# 10: End-to-end happy path smoke test

**What to build:** A scripted smoke test drives a single ticket from `needs-triage` to `done`, exercising all six Sub-agents and both human gates. Sub-agent responses are stubbed for determinism. This is the v0 acceptance criterion: a fresh `git clone` of an upstream project that copies in DSF, then runs this smoke test, must produce a `done` ticket with a complete audit history.

**Blocked by:** 04, 05, 06, 07, 08, 09

**Status:** ready-for-agent

- [ ] A scripted smoke test exists (e.g., a shell + YAML fixture under `tests/smoke/`) that drives a single ticket through the full Workflow
- [ ] The test exercises all six Sub-agents in order: Triage → Refine → Implement → Review → Verify → Merge
- [ ] The test exercises both human gates: refinement approval at `spec-awaiting-human`, merge approval at `awaiting-human-decision`
- [ ] Sub-agent responses are stubbed (canned `agent_result` envelopes) to keep the test deterministic and LLM-independent
- [ ] On a fresh `git clone` of an upstream project that adopts the DSF bundle, running the smoke test produces a `done` ticket with a complete, valid `## Audit` history covering every transition
- [ ] The smoke test exits non-zero if any transition fails, any audit event is malformed, or any human gate is bypassed
- [ ] The smoke test is documented in `CONTEXT.md` or a `tests/README.md` as the v0 acceptance criterion
- [ ] This is the canonical "DSF works end-to-end" proof for the v0 release
