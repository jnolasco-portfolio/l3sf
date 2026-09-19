# 06: Migration cut-over (wide refactor)

**What to build:** The cut-over. The opencode Orchestrator primary agent retires; `opencode.json` drops `default_agent`; the `CONTEXT.md` glossary gains the new terms; `lib/agent-result.ts` is removed; `docs/spec.md` is updated to describe the inverted architecture; the bundle ships as inverted (so a fresh copy-paste into a project drives tickets via `dsf` with no opencode primary agent). This is a wide refactor: a single edit to retire the Orchestrator fans across many sites, so the cut-over happens in this single ticket blocked by 04 + 05 (the engine and tests are both greenfield-green before retirement).

**Blocked by:** 04, 05

**Status:** ready-for-agent

- [ ] `agents/dsf-orchestrator.md` is moved to `agents/.retired/dsf-orchestrator.md` with a header comment pointing at ADR-0007 as the reason for retirement
- [ ] `opencode.json` no longer sets `default_agent` (or sets it to a no-op agent that announces "DSF is now driven via `dsf <verb>` — see `.scratch/engine-inversion/spec.md`")
- [ ] `.opencode/agents/dsf-orchestrator.md` symlink (per ADR-0001 dev convenience) is removed
- [ ] `CONTEXT.md` gains six new entries: `DSF Engine`, `Dispatch Envelope`, `Dispatch Primitive`, `Verb`, `Worker`, `Provider`. The existing `Orchestrator` entry is reframed to mean "the TS engine" rather than "the opencode primary agent."
- [ ] `docs/spec.md` sections describing the opencode Orchestrator prompt are updated to describe the inverted architecture (or marked superseded and pointed at the new spec)
- [ ] `lib/agent-result.ts` (the old hand-written validator) is deleted; all references now go through `lib/engine/envelope.ts`
- [ ] `package.json` `scripts` gain `"dsf": "tsx bin/dsf.ts"`
- [ ] `package.json` `scripts` `test` invocation list is updated to drop any tests that referenced the old hand-written `agent-result.ts` validator directly; the engine's `envelope.test.ts` covers the same surface
- [ ] `npm run typecheck`, `npm test`, and `npm run smoke` all pass on the inverted architecture
- [ ] Manual end-to-end check: copy the DSF bundle into a fresh project, drive one ticket from `needs-triage` to `done` via `dsf` verbs, verify the audit log is complete and valid
