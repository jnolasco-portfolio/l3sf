# The context7 seam resolves a library against the live API

**Status:** done

**Source:** `.scratch/dependency-resolution-grounding/spec.md` (durable spec)

**What to build:** The context7 client seam stops talking to a host that does not resolve, and stops asking for response fields the service does not send. A caller that asks the seam to resolve a package name gets back a record that carries the library's context7 id, the library's version, a bounded canonical documentation excerpt for that library, and the source URL that excerpt came from. A caller whose request fails gets a typed failure that distinguishes unauthenticated from not-found from transport failure from unparseable-response, never a record with all-null fields that reads like "this library has no surface".

**Live evidence (2026-10-20, L3SF repo `lib/engine/seams/context7.ts`):** the seam's base URL is `https://api.context7.com`. That host does not resolve:

```
$ getent hosts api.context7.com     # no output
$ getent hosts context7.com
76.76.21.21     context7.com
```

The live service publishes an OpenAPI document at `https://context7.com/openapi.json` with server base `https://context7.com/api` and two relevant endpoints:

- `GET /api/v2/libs/search` — `libraryName` (required), `query` (required). Response: `{results: [{id, title, description, branch, lastUpdateDate, state, totalTokens, totalSnippets, stars, trustScore, benchmarkScore, versions[]}]}`.
- `GET /api/v2/context` — `libraryId` (required, pattern `^/[^/]+/[^/]+([/@][^/]+)?`), `query` (required), `type` (`json`|`txt`), `fast`, `language`. Response: documentation text with `Source:` attributions.

The seam currently reads `body.id`, `body.version`, `body.surface` from a single `GET {base}/resolve?library=...&query=...`. Three of those are wrong: the endpoint does not exist, the request parameter is wrong, and `surface` is not a field the service has ever sent. `version` is also wrong-shaped: the service reports `versions` as an array of branch names, not a single version string.

**Root shape:** the seam's contract was written against an earlier or imagined shape of the context7 API and was never exercised against the live service, so no test caught it. The failure mode is indistinguishable from a network outage, because a DNS `TypeError` propagates out of the seam instead of the seam's own typed error.

**Fix (four parts, one home each):**

1. **Base URL.** The seam's default base becomes the live service base, and the configured-base override is honoured rather than ignored.
2. **Two calls.** Resolving a package name issues a search request carrying the package name and a query, then a context request carrying the resolved library id and a query. The seam's public method keeps its current signature.
3. **Field derivation.** The resolved record's id is the library id from the search response. The version is the first entry of the service's `versions` array, or null when the array is empty or absent. The surface is a bounded excerpt of the context response text. A new `source_url` field carries the source attribution the context response reports.
4. **Typed failures.** The seam distinguishes unauthenticated (HTTP 401 or 403), not-found (the search returns no results), transport failure, and unparseable-response. Each is a distinct typed error. A failure never yields a record whose fields are all null.

**Acceptance criteria:**

1. The seam's dependency record carries the resolved context7 id, the resolved version, a non-empty bounded surface excerpt, and the source URL. Given a stubbed transport returning a search response for a library with three versions and a context response with a source attribution, the record carries the id, the first version, a non-empty surface, and the source URL.
2. Given a stubbed transport returning a search response whose library has no versions, the record's version is null and every other field is still populated. The seam never invents a version.
3. The seam issues a search request carrying the package name and a query, followed by a context request carrying the resolved library id and a query. The transport stub asserts both request URLs and both parameter sets, because the wrong parameter names are the defect being fixed. Both requests target the live service base.
4. The transport is injectable. The seam's default transport is the platform fetch. No test requires network access.
5. Given a transport that fails, the seam throws a typed failure naming the service. It does not return a record with null fields.
6. Given a search response with no results, the seam throws a typed not-found failure, distinct from the transport failure.
7. Given an HTTP 401 or 403 response, the seam throws a typed unauthenticated failure, distinct from the other three.
8. Given a context response the parser does not recognize, the seam throws a typed unparseable failure carrying a bounded excerpt of the body for diagnosis.
9. The surface excerpt is bounded by a pinned character limit that the seam exports, and the bound is asserted by a test.
10. A search response that matches several libraries resolves to the best-ranked candidate, and the record reports how many candidates matched so an ambiguous resolution is visible.
11. The existing fixture client still satisfies the seam interface, and every test that used it still passes.
12. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

**Known limitations (stated, not fixed here):**

- The seam keeps the seam interface's current two-method shape. If the research phase needs the raw candidate list rather than the best candidate, that is a follow-up.
- The version is taken from the service's `versions` array, whose entries are branch and tag names rather than strict semantic versions. Matching the service's reported version against the package's installed version is a separate concern, addressed by the surface-contradiction trigger in the follow-on ticket.
- The transport has no request timeout. A hung upstream call stalls the dispatch rather than failing fast. The sibling web-search seam has the same shape, so this is a seam-wide property rather than a regression. Adding a timeout is a separate change.
- The surface excerpt is bounded by characters, not tokens. A token-based bound is deferred.

## Audit

### Reconcile (2026-10-29)

Implemented in `main` — delivered by `ee5434e` (fix(engine): the context7 seam resolves a library against the live API (dependency-resolution-grounding/01)). The acceptance criteria were verified against the current tree.
