# 03: Dispatch verb (Triage only — first end-to-end LLM-in-the-loop slice)

**What to build:** The first end-to-end mutating verb. After this ticket, a developer can run `dsf dispatch 03` against a fixture ticket at `needs-triage` and watch the Triage Sub-agent get invoked, the envelope land at the engine, the 13-step procedure accept it, and the ticket transition to `ready-to-spec` with a `transition` audit event appended under the per-ticket `flock`. This is the first slice that crosses all four layers (CLI → Verb → Engine → State-machine) for a real dispatch.

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] `lib/engine/verbs/dispatch.ts` exports `handle(args) → Promise<number>` and routes through the complete dispatch path
- [ ] The verb reads the ticket via `lib/ticket-file.ts:withTicketLock` (acquires the per-ticket `flock` before reading and writing; releases on exit, success or failure)
- [ ] Current state is loaded from the `Status:` line; the next-role lookup uses `lib/state-machine.ts` (e.g. `needs-triage` → `triage`)
- [ ] The context block rendered into the prompt includes: ticket path, feature slug, current state, audit tail
- [ ] The verb calls `runAgent({ role, prompt, promptArgs })` from `lib/engine/dispatch.ts`
- [ ] The returned envelope is passed to `lib/orchestrator-decide.ts:decide(envelope, ticket)` (the 13-step procedure as a pure function)
- [ ] On accepted transition: append a `transition` audit event via `lib/audit-log.ts:append`; atomic `.tmp` + `mv` via `lib/ticket-file.ts`
- [ ] On rejected transition: append a `rejection` audit event with the reason verbatim; do not change `Status:`
- [ ] `dsf dispatch 03` exits 0 on transition, 1 on rejection (reason on stderr)
- [ ] Demoable: against a fixture ticket at `needs-triage`, with a mock opencode binary emitting a canned triage envelope, `dsf dispatch 03` transitions the ticket to `ready-to-spec` and `## Audit` gains one transition event
- [ ] The fixture-driven dispatch is covered by a test in `tests/engine/replay.test.ts` (using the mock driver introduced in this ticket — the full replay harness lands in ticket 05)
- [ ] `npm run typecheck` passes; the dispatch test passes deterministically
