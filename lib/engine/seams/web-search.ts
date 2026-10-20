// Web search seam (ADR-0017). The dsf-research sub-skill calls
// `web_search` to resolve recent API changes, error lookups, or unindexed
// information when context7 returns nothing. The seam reads
// `BRAVE_SEARCH_API_KEY` (the standard Brave env var — no DSF prefix) to
// authenticate requests.
//
// Two implementations exist:
// - `HttpBraveSearchClient`: real HTTP client against the Brave API.
// - `FixtureBraveSearchClient`: deterministic fixture-backed client for tests.
//
// The dispatch primitive wires the appropriate implementation based on
// whether `BRAVE_SEARCH_API_KEY` is set. When the key is missing, the
// closure throws `BraveSearchUnavailableError` — the research sub-skill
// only calls web_search when `web_search_enabled` is explicitly passed.
//
import {
  defaultHttpFetch,
  type HttpFetch,
} from "./http-transport.ts";

// The Brave Search API v1 format: GET {base}/res/v1/web/search?q=<query>&count=<n>
export const BRAVE_SEARCH_API_BASE = "https://api.search.brave.com";

export interface BraveSearchResult {
  title: string;
  url: string;
  snippet: string | null;
}

export interface BraveSearchClient {
  search(query: string, maxResults: number): Promise<BraveSearchResult[]>;
}

/** The base class for the seam's typed failures. */
export class BraveSearchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BraveSearchError";
  }
}

/** Throws when the configured client cannot authenticate. */
export class BraveSearchUnavailableError extends BraveSearchError {
  constructor() {
    super("web search unavailable — check BRAVE_SEARCH_API_KEY");
    this.name = "BraveSearchUnavailableError";
  }
}

/** Throws when the service rejected the credential (HTTP 401 / 403). */
export class BraveSearchUnauthenticatedError extends BraveSearchError {
  constructor() {
    super("web search credential rejected — check BRAVE_SEARCH_API_KEY");
    this.name = "BraveSearchUnauthenticatedError";
  }
}

// Real HTTP client. Reads `BRAVE_SEARCH_API_KEY` from the process environment;
// uses `BRAVE_API_BASE` when set, falling back to the production endpoint.
// The transport is injectable so the seam's tests never touch the network.
export class HttpBraveSearchClient implements BraveSearchClient {
  private readonly apiKey: string;
  private readonly apiBase: string;
  private readonly fetchImpl: HttpFetch;

  constructor(
    apiKey: string,
    apiBase: string = BRAVE_SEARCH_API_BASE,
    fetchImpl: HttpFetch = defaultHttpFetch,
  ) {
    this.apiKey = apiKey;
    this.apiBase = apiBase.replace(/\/+$/, "");
    this.fetchImpl = fetchImpl;
  }

  async search(query: string, maxResults: number): Promise<BraveSearchResult[]> {
    const url = new URL(`${this.apiBase}/res/v1/web/search`);
    url.searchParams.set("q", query);
    url.searchParams.set("count", String(Math.max(1, maxResults)));

    let resp: Awaited<ReturnType<HttpFetch>>;
    try {
      resp = await this.fetchImpl(url.toString(), {
        method: "GET",
        headers: {
          // Brave API uses both Bearer auth AND X-Subscription-Token
          Authorization: `Bearer ${this.apiKey}`,
          "X-Subscription-Token": this.apiKey,
          Accept: "application/json",
        },
      });
    } catch {
      throw new BraveSearchUnavailableError();
    }

    if (resp.status === 401 || resp.status === 403) {
      throw new BraveSearchUnauthenticatedError();
    }

    if (!resp.ok) {
      throw new BraveSearchUnavailableError();
    }

    const body = (await resp.json()) as Record<string, unknown>;
    const web = body.web as Record<string, unknown> | undefined;
    const results = (web?.results as unknown[] | undefined) ?? [];
    return results
      .slice(0, maxResults)
      .map((r) => ({
        title: ((r as Record<string, unknown>)?.title as string) ?? "",
        url: ((r as Record<string, unknown>)?.url as string) ?? "",
        snippet: ((r as Record<string, unknown>)?.description as string | undefined) ?? null,
      }));
  }
}

// Fixture-backed client. Returns deterministic values for known queries;
// used in tests that drive the research subgraph without a real API key.
export class FixtureBraveSearchClient implements BraveSearchClient {
  async search(query: string, maxResults: number): Promise<BraveSearchResult[]> {
    // A small fixture set covers the happy-path tests.
    const fixtures: Record<string, BraveSearchResult[]> = {
      "tanstack-query latest version": [
        {
          title: "TanStack Query v5 Documentation",
          url: "https://tanstack.com/query/latest",
          snippet: "The 100% TypeScript cache abstraction for managing server state in React, Vue, Svelte, and Solid.",
        },
      ],
    };
    return fixtures[query]?.slice(0, maxResults) ?? [];
  }
}

// Factory — chosen by the dispatch primitive based on env presence.
//
// The dispatch primitive wires the appropriate implementation based on
// whether `BRAVE_SEARCH_API_KEY` is set. When the key is missing, the
// returned client's `search()` method throws `BraveSearchUnavailableError`
// — matching the seam's docstring (lines 11-14 above) and the bridge's
// `callErrorToResult` mapping (`lib/mcp/server.ts:267`), which surfaces
// the typed error to the caller instead of fabricating a successful
// `[]` response (QA bug 04 — fabricated-web-search-provenance).
//
// Production wiring never instantiates `FixtureBraveSearchClient` (the
// fixture is reachable only via direct test construction). The factory
// itself does not throw so the MCP bridge (`bin/dsf-mcp.ts`) and other
// eager call sites can build the client before the key is consulted —
// only `search()` is gated on key availability.
export function createBraveSearchClient(): BraveSearchClient {
  const key = process.env.BRAVE_SEARCH_API_KEY;
  if (!key) {
    return {
      async search(_query: string, _maxResults: number): Promise<BraveSearchResult[]> {
        throw new BraveSearchUnavailableError();
      },
    };
  }
  const base = process.env.BRAVE_API_BASE ?? BRAVE_SEARCH_API_BASE;
  return new HttpBraveSearchClient(key, base);
}