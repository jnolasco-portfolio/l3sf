---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
iter: "1"
---

# Dependency resolution happens once at refine time, not on every implement dispatch

## Problem Statement

L3SF's design intends dependency resolution to be a refine-time artifact: the research phase resolves each external dependency to a `name@version (context7_id)` binding plus a one-line `surface` hint, writes it into spec.md `## External Dependencies`, and the implement Sub-agent consumes it. The implement role's prompt makes library grounding a precondition, instructs the agent to query context7 per library, and provides a `node_modules` read as the fallback.

On the engine path, none of that happens. Six independent breaks stack on top of each other, and every one of them is invisible to the operator.

**Break 1, the API base URL is dead.** The context7 seam reads `https://api.context7.com`. That host does not resolve. The live API base is `https://context7.com/api`. Every call from the seam fails with a DNS `TypeError`, not even the client's own `Context7UnavailableError`.

**Break 2, the request shape is wrong.** The live endpoints require `libraryName` on the search path and `libraryId` on the context path, plus a `query` on both. The seam sends a bare dependency name to a single `/resolve` endpoint that no longer exists in the API surface. Every form returns HTTP 400 `invalid_format`.

**Break 3, the response fields do not exist.** The seam reads `body.id`, `body.version`, and `body.surface`. The live search response carries `id`, `title`, `description`, `branch`, `lastUpdateDate`, `state`, `totalTokens`, `totalSnippets`, `stars`, `trustScore`, `benchmarkScore`, and `versions[]` (an array of branch names). There is no `surface` field. `surface` is `null` for every library, forever, even with a working transport.

**Break 4, failures are counted as successes.** The refine research phase increments its context7 query counter in both the success path and the catch path. `**Research:** context7=3 queries` is printed whether or not any query succeeded. A sweep report described three DNS failures as "live network".

**Break 5, the tool is not wired.** The engine's wired tool catalog binds `context7_query` and `web_search` to `notWired`, whose execute throws `ToolNotWiredError`. Both are nonetheless declared in the implement, review, and research role allowlists, and the prompts instruct the model to call them. The implement agent discovers the tool is dead at runtime, mid-dispatch, after spending steps on it. That discovery repeats on every dispatch.

**Break 6, the research role cannot reach context7 at all.** `research` is absent from the workflow role list and from the per-role tooling map. The research subgraph therefore cannot bind its own toolset and binds the refine role's toolset instead, which declares neither `context7_query` nor `web_search`.

The consequence is that the real dependency resolution, the installed version and the actual API surface, happens at implement time by reading `node_modules`, inside the 40-step tool-loop budget, on every dispatch, for every ticket. That is 5 to 8 steps per dispatch, roughly 15 to 20 percent of the budget, spent re-deriving something the architecture says was resolved once at refine time.

Two further effects follow. The `**Resolved Libraries:**` ticket preamble and the spec.md `## External Dependencies` entries are decorative: with `context7_id`, `version`, and `surface` all null, they carry nothing. And the implement prompt's "Library surface contradiction" scope-change trigger, the one that stops a dispatch when the refined binding disagrees with the installed package, is unreachable: implement never receives a surface, so it can never contradict one.

## Proposed Solution

Resolve each dependency once at refine time and make the resolved facts a durable, committed artifact. Implement's grounding becomes a read of that artifact rather than a live query.

Four coordinated changes, one home each:

1. **The context7 seam talks to the live API.** Two calls instead of one: search to resolve a package name to a context7 library id, then context to fetch the canonical documentation for that id. The `surface` field becomes the bounded canonical documentation excerpt, which is what the API actually serves. A new `source_url` field records where the excerpt came from, so the artifact is reviewable and reproducible.

2. **The engine wires the tools it promises.** `context7_query` and `web_search` bind to real clients in the wired tool catalog. Where a client cannot authenticate, the tool returns a typed, actionable result instead of throwing, so the calling role can degrade honestly.

3. **The research role binds its own toolset.** `research` becomes a first-class workflow role with its own tooling entry, and the research subgraph binds that entry rather than refine's.

4. **The resolved dependency becomes a durable artifact.** The research phase's external-dependency entries carry the resolved version, the context7 id, the surface excerpt, and the source URL. The spec.md `## External Dependencies` section renders them so that the implement role reads them from the committed spec.md rather than from the network.

The implement role's Library grounding section then becomes: read the pinned surface for each dependency from spec.md, confirm it covers the symbols the acceptance criteria depend on, record the confirmation. One file read, zero tool calls, zero network. The `node_modules` read stays as the declared fallback for libraries the research phase could not resolve.

## Out of Scope

- The wall-clock tool-loop budget, the anti-thrash detectors, the per-role step ceilings, the commit-pin enforcement, and the implement tool-surface additions (`git_status`, `run_command`, `edit_file`, `append_audit`). These are the later phases of the implementation-workflow-stability plan and depend on this one landing first.
- Shrinking the 24 KB implement role prompt. That is prompt refactoring and belongs with the guard migration that removes prose rules.
- The Brave Search API key. Wiring the tool is in scope; provisioning a credential is not.
- The `surface` field's meaning for dependencies the research phase cannot resolve. Such entries stay null and are declared unresolved, not guessed.

## User Stories

1. As a refine operator, I want the research phase to actually reach the context7 API, so that the spec I approve carries real library bindings rather than null placeholders.
2. As a refine operator, I want the research provenance stamp to distinguish attempted queries from successful ones, so that I can tell whether the bindings in the spec came from a live lookup or from a fallback.
3. As a refine operator, I want each resolved dependency to carry the version, the context7 id, the canonical documentation excerpt, and the source URL, so that the spec is self-contained and I can verify a binding without leaving the document.
4. As an implement operator, I want the implement role to read library surfaces from the committed spec rather than query the network, so that grounding does not consume the dispatch's step budget and the grounding is reproducible from the commit alone.
5. As an implement operator, I want a dependency the research phase could not resolve to be declared unresolved in the spec, so that the implement role knows to use the documented fallback instead of guessing.
6. As a review operator, I want the library-grounding evidence to be reviewable, so that I can confirm the implementation used the bindings the spec pinned.
7. As a repository maintainer, I want the research role to declare the tools it documents, so that a prompt promising a tool and an engine that cannot provide it is a build-time failure rather than a per-dispatch surprise.
8. As a repository maintainer, I want the context7 seam to have one correct base URL and one correct request shape, so that the seam does not fail for a reason that looks like a network outage.

## Functional Requirements

- **FR-1.** The context7 seam resolves a package name to a context7 library id by searching the live API, and fetches the canonical documentation for that id by requesting the live context endpoint.
- **FR-2.** The seam's dependency record carries the resolved context7 id, the resolved version, a bounded canonical documentation excerpt, and the source URL of that excerpt.
- **FR-3.** The seam's version is null when the live API reports no versions for the library. The seam never invents a version.
- **FR-4.** The engine's wired tool catalog binds `context7_query` and `web_search` to working clients rather than to the not-wired stub.
- **FR-5.** A tool call whose client cannot authenticate returns a typed result that names the missing credential. It does not throw an opaque error and it does not silently succeed.
- **FR-6.** `research` is a workflow role with its own tooling entry, and the research subgraph binds the research role's declared tools.
- **FR-7.** The research phase's provenance distinguishes the number of queries attempted from the number that succeeded.
- **FR-8.** The spec.md `## External Dependencies` entry for a resolved dependency carries the version, the context7 id, the surface excerpt, and the source URL.
- **FR-9.** A dependency the research phase could not resolve is marked unresolved in the spec, and the implement role's documented fallback for it is the installed-package read.
- **FR-10.** The implement role's library grounding reads the pinned surface from the committed spec. It makes no context7 call.
- **FR-11.** The web search client honours its configured base URL.

## Non-Functional Requirements

- **NFR-1.** No change to the tool-loop step ceiling, the wall-clock budget, or the write-todo planning budget. This feature changes what a dispatch reads, not how long it may run.
- **NFR-2.** The context7 seam remains testable without network access. Every existing test that exercises the seam uses a fixture client or a stubbed transport.
- **NFR-3.** The surface excerpt is bounded. A single dependency's excerpt does not exceed a size that would push the implement role's prompt past its current budget.
- **NFR-4.** The research phase's per-array output caps are unchanged.
- **NFR-5.** The change is confined to the context7 seam, the web search seam, the wired tool catalog, the role vocabulary, the research subgraph, the refine research phase, the spec rendering, and the implement role prompt.

## Testing Strategy

A good test asserts external behavior: what a caller observes from the seam, the tool catalog, the research phase, the rendered spec, and the role prompt. It does not assert internal call sequences.

- **The context7 seam.** A stubbed transport returns canned API responses. Tests assert the parsed dependency record for a library with versions, for a library without versions, and for a transport failure. The transport stub asserts the request shape (endpoint path, parameter names) because the wrong parameter names are the defect being fixed.
- **The wired tool catalog.** Calling `context7_query` through the wired catalog returns a resolved record. Calling it with no configured credential returns a typed result naming the credential rather than throwing.
- **The role vocabulary.** A test asserts that every workflow role has a tooling entry and that the research subgraph binds the research role's tools.
- **The research phase.** A test asserts that the provenance stamp reports attempted and successful counts separately, with a fixture client that fails one of two queries.
- **The spec rendering.** A test asserts that a resolved dependency renders with version, context7 id, surface, and source URL, and that an unresolved dependency renders as unresolved.
- **The implement role prompt.** A source-pin test asserts the Library grounding section reads the pinned surface from the spec and does not instruct the agent to make a live context7 call.

Prior art: the existing seam tests under `tests/engine/seams/`, the wired-tool tests under `tests/engine/langgraph/wired-tools.test.ts`, the research phase tests under `tests/spec-workflow/refine.test.ts`, and the prompt source pins in `tests/agent-frontmatter-audit.test.ts`.

## Testable Acceptance Criteria

- AC-1: Given a stubbed transport that returns a context7 search response for a library with three versions, the context7 seam's resolved record carries the library id, the first reported version, a non-empty bounded surface excerpt, and the source URL.
- AC-2: Given a stubbed transport that returns a search response whose library has no versions, the resolved record's version is null and the record is otherwise complete.
- AC-3: Given a stubbed transport, the seam issues a search request carrying the package name and a query, followed by a context request carrying the resolved library id and a query. Both requests target the live API base.
- AC-4: Given a transport that fails, the seam returns a typed failure naming the service. It does not return a record with null fields that a caller would read as "the library has no surface".
- AC-5: The engine's wired tool catalog binds `context7_query` to a working client. A tool call through the catalog returns a resolved record.
- AC-6: With no credential configured, a `context7_query` call returns a typed result naming the missing credential. It does not throw an untyped error.
- AC-7: The web search client honours its configured base URL. A test with a non-default base URL asserts the request targets that base.
- AC-8: Every workflow role has an entry in the per-role tooling map, and the research role's entry declares the context7 and web search tools.
- AC-9: The research subgraph binds the research role's declared tools, not another role's. A test asserts the bound tool set contains the context7 tool.
- AC-10: Given a fixture client where one of two context7 queries fails, the research provenance stamp reports one attempt and one success, and the two counts are distinguishable in the rendered stamp.
- AC-11: Given a resolved dependency, the spec.md `## External Dependencies` entry carries the version, the context7 id, the surface excerpt, and the source URL.
- AC-12: Given a dependency the research phase could not resolve, the spec.md entry marks it unresolved and names the installed-package read as the implement role's documented fallback for it.
- AC-13: The implement role prompt's library grounding section instructs the agent to read the pinned surface from the spec and does not instruct the agent to make a live context7 call.
- AC-14: The implement role prompt retains the library-surface-contradiction scope-change trigger, now reachable because the surface is populated.
- AC-15: The type check reports zero errors and the full test suite reports zero failures.

## Edge Cases

- A package name that matches several context7 libraries. The seam returns the best-ranked candidate and records the alternatives count, so a caller can see the resolution was ambiguous.
- A package name that matches no context7 library. The seam returns a typed "not found" and the research phase records the dependency as unresolved. It does not fall back to a guessed id.
- A library whose context7 id resolves but whose context endpoint returns an empty body. The surface is null, the dependency is recorded as resolved-without-surface, and the implement role's fallback applies.
- A transport that returns HTTP 401 or 403. The seam returns a typed "unauthenticated" failure distinct from a "not found" failure.
- A transport that returns a body the parser does not recognize. The seam returns a typed "unparseable" failure and includes a bounded excerpt for diagnosis. It does not return a record with null fields.
- A dependency with more than five versions. The seam returns the best-ranked version, not the list, so the record stays bounded.
- A dependency whose context7 id carries a version suffix. The seam preserves it, so the pinned surface is version-specific.
- A research phase where every query fails. The stamp reports zero successes and the spec carries every dependency as unresolved. This is a legitimate, honest outcome and must not be an error.
- An implement dispatch where the spec's pinned surface contradicts the installed package. The implement role stops at the scope-change surface with the library-surface-contradiction reason.

## Error-Handling Requirements

- Every context7 failure is typed and distinguishable: unauthenticated, not found, transport failure, unparseable response.
- A typed failure never yields a dependency record whose fields are all null. A caller must be able to tell "not resolved" from "resolved with no surface".
- The research phase never aborts on a context7 failure. ADR-0017's contract is that a failure degrades to an unresolved dependency.
- The web search client honours its base URL and reports an authentication failure typed, distinct from a transport failure.

## External Dependencies

- context7 HTTP API, base `https://context7.com/api`. Two endpoints: the library search endpoint taking `libraryName` and `query`, and the context endpoint taking `libraryId` and `query`. Both require the `CONTEXT7_API_KEY` bearer credential. The search response carries `id`, `title`, `description`, `branch`, `lastUpdateDate`, `state`, `totalTokens`, `totalSnippets`, `stars`, `trustScore`, `benchmarkScore`, and `versions[]`. The context response is a documentation text with source attributions.
- Brave Search API for the web search seam. Base `https://api.search.brave.com`. Requires `BRAVE_SEARCH_API_KEY`. Not provisioned in this feature.

## Codebase Anchors

- `lib/engine/seams/context7.ts` — the context7 client seam. Base URL, request shape, and the `surface` and `version` field derivation live here.
- `lib/engine/seams/web-search.ts` — the Brave client seam. The hardcoded request URL that ignores the configured base lives here.
- `lib/engine/seams/tools.ts` — the wired tool catalog. The not-wired bindings for `context7_query` and `web_search` live here.
- `lib/engine/langgraph/roles.ts` — the workflow role vocabulary.
- `lib/engine/langgraph/role-tools.ts` — the per-role tooling map.
- `lib/engine/langgraph/subgraphs/research.ts` — the research subgraph and the role it binds.
- `lib/spec-workflow/refine.ts` — the research phase, the context7 query loop, and the provenance counter.
- `lib/refine-spec.ts` — the spec section rendering, including the external dependencies section.
- `skills/l3sf-research/schemas.ts` — the external dependency schema.
- `lib/engine/langgraph/prompts/l3sf-implement.md` — the implement role's library grounding section and its scope-change triggers.
- `docs/adr/0017-research-phase-sub-skill.md` — the research phase contract.

## Data and Migration Considerations

No stored data changes shape. The spec.md external dependencies section gains fields on existing entries. Existing spec.md files that carry the old single-line binding form remain readable; the implement role's fallback covers an entry that lacks a pinned surface.

## Security and Privacy Considerations

The context7 credential is read from the environment and never written to a spec, a ticket, or a log. The surface excerpt contains only public library documentation. The web search client's opt-in gate is unchanged.

## Observability Requirements

A context7 failure names its type in the typed result so the operator can tell an authentication problem from a not-found from a transport problem. The research provenance reports attempted and successful counts separately so a reader can see whether the spec's bindings came from a live lookup.

## Rollback Considerations

Each of the four changes is independently revertable. Reverting the tool wiring restores the not-wired stubs, which returns the engine to its current behaviour with the implement role falling back to the installed-package read. Reverting the seam changes returns the seam to its current non-functional state, which the refine research phase already tolerates.

## Applicable ADRs

- ADR-0017 — the research phase sub-skill. The query-once-per-dependency contract and the failure-degrades-to-null contract.
- ADR-0011 — the role prompt is the single source of truth for role instructions. The implement prompt edit lands there.
- ADR-0004 — the per-repo git policy for `.scratch/`. The spec.md is tracked, so the pinned surface is committed with the implementation.
- ADR-0028 — the off-engine skill contract. The off-engine bridge exposes a live context7 client and must keep working.

## Open Questions

- Whether the surface excerpt should be bounded by characters or by tokens. This feature bounds by characters and pins the bound. A token-based bound is deferred.
- Whether a dependency that resolves but yields no surface should be treated as unresolved for the implement role's fallback purposes, or as resolved with an empty surface. This feature treats it as resolved-without-surface and names the fallback for it. The alternative is a follow-up.
