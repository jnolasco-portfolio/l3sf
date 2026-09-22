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

- [ ] `package.json` adds `better-sqlite3` as a runtime dep
- [ ] `lib/engine/langgraph/checkpointer.ts` exports `buildCheckpointer()` returning a LangGraph `SqliteSaver` rooted at `<DSF_HOME>/.runs/runs.db`; the directory is created if missing
- [ ] The dispatch primitive compiles subgraphs with `compile({ checkpointer })` and threads a `threadId` of `<feature>-<NN>` per ticket
- [ ] A new test `tests/engine/langgraph/checkpointer.test.ts`: drives the triage subgraph (ticket 04), kills the underlying tool-loop driver mid-run, restarts with the same `threadId`, and asserts the subgraph resumes from the last checkpoint and emits the expected envelope
- [ ] A new test `tests/engine/langgraph/checkpointer-rebuild.test.ts`: writes a `## Audit` event manually, then drives a subgraph whose `threadId` matches; the subgraph reads the latest `## Audit` and rebuilds its state from the audit (not from the Sqlite checkpoint alone), so audit and checkpoint stay consistent
- [ ] `lib/orchestrator-decide.ts` is unchanged: the Engine still uses the audit log for transitions; the Sqlite checkpoint is only consulted inside LangGraph
- [ ] The replay harness still passes; the new checkpointer does not break the canned-envelope path
- [ ] The `<DSF_HOME>/.runs/` directory is `.gitignore`-d at the Harness root so run state never gets committed
- [ ] `npm run typecheck` passes
- [ ] `npm test` passes

## Audit
