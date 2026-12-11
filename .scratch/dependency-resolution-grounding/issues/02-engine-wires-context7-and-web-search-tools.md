# The engine wires the context7 and web search tools it promises

**Status:** done

**Source:** `.scratch/dependency-resolution-grounding/spec.md` (durable spec)

**Blocked by:** 01

**What to build:** The engine's wired tool catalog binds `context7_query` and `web_search` to working clients instead of to the not-wired stub. A role that calls `context7_query` gets a resolved library record back. A role that calls `context7_query` on a machine with no credential configured gets a typed, actionable result naming the missing credential, not an opaque thrown error. The web search client honours its configured base URL instead of ignoring it.

**Live evidence (2026-10-20, L3SF repo `lib/engine/seams/tools.ts:478-485`):**

```ts
context7_query: {
  ...TOOL_CATALOG.context7_query,
  execute: notWired("context7_query"),
},
web_search: {
  ...TOOL_CATALOG.web_search,
  execute: notWired("web_search"),
},
```

The not-wired stub throws `ToolNotWiredError`. Both tools are nonetheless declared in the implement role's tooling entry, the review role's tooling entry, and the research role's tooling entry, and the role prompts instruct the model to call them. The implement agent discovers the tool is dead at runtime, mid-dispatch, after spending steps on it, and that discovery repeats on every dispatch. The 2026-10-20 sweep log records the agent reaching the same conclusion at step 11: "context7 isn't wired in this run, so I'll rely on the stable, documented express/zod surfaces."

The web search seam has the mirror defect. `lib/engine/seams/web-search.ts` stores a configured base in the constructor at line 41 and then hardcodes the request URL at line 47, so the configured base is dead.

**Root shape:** the wired tool catalog and the contract-only catalog are separate maps, and the two context7-related entries were never moved from the contract-only map to the wired one. The role prompts and the role tooling entries were updated to promise the tool, and the engine was not.

**Fix (three parts, one home each):**

1. **Wire the catalog.** The wired catalog binds `context7_query` to the context7 client and `web_search` to the web search client.
2. **Degrade honestly.** A client that cannot authenticate returns a typed result naming the missing credential rather than throwing. The calling role reads that result and can record it as a known limitation, which is what the role prompts already instruct it to do.
3. **Honour the configured base.** The web search client targets its configured base URL.

**Acceptance criteria:**

1. The wired tool catalog binds `context7_query` to a working client. A call through the catalog with a stubbed client returns a resolved library record.
2. The wired tool catalog binds `web_search` to a working client. A call through the catalog with a stubbed client returns a search result.
3. With no credential configured, a `context7_query` call returns a typed result naming the missing credential. It does not throw an untyped error and it does not report success with an empty result.
4. With no credential configured, a `web_search` call returns a typed result naming the missing credential, with the same shape as the context7 case.
5. The web search client targets its configured base URL. A test with a non-default base asserts the request targets that base.
6. The context7 tool's description states that it resolves a package name and returns the canonical documentation excerpt, not the old single-endpoint contract.
7. The tools the wired catalog binds are exactly the tools the roles declare. A test asserts that every tool name any role declares has a working binding in the wired catalog, so the next role that declares a tool cannot inherit this defect silently.
8. The policy gate still governs the bound tools. A denied call is refused before the client runs.
9. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The Brave Search credential is not provisioned. The tool is wired and reports the missing credential honestly; it does not search. Provisioning a credential is out of scope.
- The context7 tool still makes two upstream calls per invocation. Caching belongs with the durable-artifact change in the follow-on ticket.
- Neither seam's transport has a request timeout. A hung upstream call stalls the dispatch rather than failing fast. This is a seam-wide property, not a regression.

**Two defects found and fixed alongside the wiring:**

- The web-search seam stored a configured base URL and then hardcoded the production endpoint, so `BRAVE_API_BASE` was dead. The client now targets its configured base.
- The web-search seam never sent the query. The request URL carried no query parameters, so Brave answered with its default result set regardless of what was asked. The client now sends `q` and `count`.

**One extraction:** the two seams both need an injectable HTTP transport, so the transport contract and the platform-fetch adapter moved to a shared `http-transport` module. The context7 seam's transport type is now an alias of it, so the seam's published names are unchanged.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `71167f4` (fix(engine): the engine wires the context7 and web search tools it promises (dependency-resolution-grounding/02)). The acceptance criteria were verified against the current tree.
