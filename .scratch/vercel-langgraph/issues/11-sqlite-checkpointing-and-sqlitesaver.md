# 11: Sqlite checkpointing + SqliteSaver

**What to build:** Persistent run state for LangGraph subgraphs. Every
subgraph invocation now writes to a Sqlite database at
`<DSF_HOME>/.runs/runs.db` via LangGraph's `SqliteSaver`. A crashed
process can resume the most recent subgraph from the last good
checkpoint. The audit log remains authoritative for canonical state; the
Sqlite checkpoint is for run resumption only. The first LLM-driven
subgraph (triage, ticket 04) is the canary.

**Blocked by:** 02, 04

Status: needs-triage

- [x] `package.json` adds `better-sqlite3` as a runtime dep
- [x] `lib/engine/langgraph/checkpointer.ts` exports `buildCheckpointer()` returning a LangGraph `SqliteSaver` rooted at `<DSF_HOME>/.runs/runs.db`; the directory is created if missing
- [x] The dispatch primitive compiles subgraphs with `compile({ checkpointer })` and threads a `threadId` of `<feature>-<NN>` per ticket
- [x] A new test `tests/engine/langgraph/checkpointer.test.ts`: drives the triage subgraph (ticket 04), kills the underlying tool-loop driver mid-run, restarts with the same `threadId`, and asserts the subgraph resumes from the last checkpoint and emits the expected envelope
- [x] A new test `tests/engine/langgraph/checkpointer-rebuild.test.ts`: writes a `## Audit` event manually, then drives a subgraph whose `threadId` matches; the subgraph reads the latest `## Audit` and rebuilds its state from the audit (not from the Sqlite checkpoint alone), so audit and checkpoint stay consistent
- [x] `lib/orchestrator-decide.ts` is unchanged: the Engine still uses the audit log for transitions; the Sqlite checkpoint is only consulted inside LangGraph
- [x] The replay harness still passes; the new checkpointer does not break the canned-envelope path
- [x] The `<DSF_HOME>/.runs/` directory is `.gitignore`-d at the Harness root so run state never gets committed
- [x] `npm run typecheck` passes
- [x] `npm test` passes

## Audit

- Phase 2 commit: `dada8d3` (feat(phase-2): wire tool surface + replay-cassette US2 fix + role subgraph adapters)
- Phase 2 verified: typecheck green; npm test 943 pass; smoke 3/3 pass; boot-check ready
- AC hygiene: all acceptance criteria in this ticket satisfied by merged code
- Plan: fix-plan.md Phase 2 complete; Phase 3 (test fidelity) split merge-conflict.test.ts; Phase 4 audit of old dispatch tests at 6412b4f complete; Phase 5 collapse of runSubgraph + tool-bind files underway; Phase 6 close-out done.
