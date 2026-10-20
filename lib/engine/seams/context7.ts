// Context7 client seam (ADR-0017). The research sub-skill calls
// `context7_query` to resolve library metadata: context7 id, version, and
// the library's canonical API surface.
//
// The context7 service publishes an OpenAPI document at
// `https://context7.com/openapi.json`. Its server base is
// `https://context7.com/api`, and resolving a package name is two calls:
//
//   1. GET {base}/v2/libs/search?libraryName=<package>&query=<query>
//      -> { results: [{ id, title, description, branch, versions[], ... }] }
//   2. GET {base}/v2/context?libraryId=<id>&query=<query>&type=txt
//      -> documentation text with `Source:` attributions
//
// The service has no `surface` field and no single `version` field. The
// surface IS the context response text; the versions are the search
// response's `versions` array (branch and tag names).
//
// Two implementations exist:
// - `HttpContext7Client`: real HTTP client against the context7 API. Its
//   transport is injectable so the seam is testable without network access.
// - `FixtureContext7Client`: deterministic fixture-backed client for tests.
//
// `createContext7Client()` wires the implementation based on whether
// `CONTEXT7_API_KEY` is set. When the key is absent it returns a client
// whose every call raises `Context7UnauthenticatedError` — never the
// fixture. Returning the fixture from the production factory would fabricate
// a resolved record with null fields, which reads to a caller exactly like
// "this library has no surface". The web-search seam already follows this
// rule (see `BraveSearchUnavailableError`).
import { z } from "../../../lib/zod.ts";
import {
  defaultHttpFetch,
  type HttpFetch,
  type HttpFetchResponse,
} from "./http-transport.ts";

export const Context7LibrarySchema = z.object({
  context7_id: z.string().nullable(),
  version: z.string().nullable(),
  surface: z.string().nullable(),
  /** Where the surface excerpt came from. Absent on records that never
   *  resolved a source (the fixture double, or a hand-built record). */
  source_url: z.string().nullable().optional(),
  /** How many libraries the search matched. Absent on records that did not
   *  come from a search, so an ambiguous resolution is visible to a caller. */
  candidate_count: z.number().int().nonnegative().optional(),
});

export type Context7Library = z.infer<typeof Context7LibrarySchema>;

export interface Context7Client {
  query(library: string, query?: string): Promise<Context7Library>;
}

// The live service base. The previous default, `https://api.context7.com`,
// does not resolve; the service moved to `https://context7.com/api`.
export const CONTEXT7_API_BASE = "https://context7.com/api";

// The surface excerpt is bounded so one dependency's documentation cannot
// blow up the implement role's prompt. Pinned by a test.
export const CONTEXT7_SURFACE_CHAR_LIMIT = 2000;

/** The transport the seam uses. Injectable so tests need no network. */
export type Context7Fetch = HttpFetch;
export type Context7FetchResponse = HttpFetchResponse;

const defaultFetch: Context7Fetch = defaultHttpFetch;

// --- typed failures -------------------------------------------------------
//
// Every failure mode is distinguishable, because a caller must be able to
// tell "not resolved" from "resolved with no surface", and an operator must
// be able to tell an authentication problem from a not-found from a
// transport problem.

/** The base class for the seam's typed failures. */
export class Context7Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Context7Error";
  }
}

/** The credential is missing or rejected (HTTP 401 / 403). */
export class Context7UnauthenticatedError extends Context7Error {
  override readonly name = "Context7UnauthenticatedError";
  constructor(message = "context7 credential missing or rejected — check CONTEXT7_API_KEY") {
    super(message);
  }
}

/** The service matched no library for the package name. */
export class Context7NotFoundError extends Context7Error {
  override readonly name = "Context7NotFoundError";
  readonly library: string;
  constructor(library: string) {
    super(`context7 matched no library for '${library}'`);
    this.library = library;
  }
}

/** The transport failed, or the service returned a non-success status. */
export class Context7UnavailableError extends Context7Error {
  override readonly name = "Context7UnavailableError";
  constructor(message = "context7 service unavailable") {
    super(message);
  }
}

/** The response body was not in a shape the seam recognises. */
export class Context7UnparseableError extends Context7Error {
  override readonly name = "Context7UnparseableError";
  readonly excerpt: string;
  constructor(message: string, excerpt: string = "") {
    super(message);
    this.excerpt = excerpt;
  }
}

/** Truncates a documentation body to the pinned surface bound. */
export function excerptSurface(
  text: string,
  limit: number = CONTEXT7_SURFACE_CHAR_LIMIT,
): string {
  const trimmed = text.trim();
  if (trimmed.length <= limit) return trimmed;
  return `${trimmed.slice(0, limit)}…`;
}

// The context response attributes each excerpt to a source URL on a
// `Source: <url>` line.
const SOURCE_LINE_PATTERN = /^Source:\s*(\S+)/m;

/** Extracts the first source attribution from a context response. */
export function sourceUrlOf(text: string): string | null {
  const match = SOURCE_LINE_PATTERN.exec(text);
  return match?.[1] ?? null;
}

interface SearchCandidate {
  readonly id: string;
  readonly versions: readonly string[];
  readonly matchCount: number;
}

// Real HTTP client. Reads `CONTEXT7_API_KEY` from the process environment;
// uses `CONTEXT7_API_BASE` when set (standard context7 env var), falling
// back to the live service base.
export class HttpContext7Client implements Context7Client {
  private readonly apiKey: string;
  private readonly apiBase: string;
  private readonly fetchImpl: Context7Fetch;

  constructor(
    apiKey: string,
    apiBase: string = CONTEXT7_API_BASE,
    fetchImpl: Context7Fetch = defaultFetch,
  ) {
    this.apiKey = apiKey;
    this.apiBase = apiBase.replace(/\/+$/, "");
    this.fetchImpl = fetchImpl;
  }

  async query(library: string, query?: string): Promise<Context7Library> {
    const effectiveQuery =
      query !== undefined && query.trim().length > 0 ? query : library;
    const candidate = await this.search(library, effectiveQuery);
    const body = await this.context(candidate.id, effectiveQuery);
    const surface = body.trim().length === 0 ? null : excerptSurface(body);
    return {
      context7_id: candidate.id,
      version: candidate.versions[0] ?? null,
      surface,
      source_url: sourceUrlOf(body),
      candidate_count: candidate.matchCount,
    };
  }

  /** Resolves a package name to a context7 library id and its versions. */
  private async search(library: string, query: string): Promise<SearchCandidate> {
    const url = new URL(`${this.apiBase}/v2/libs/search`);
    url.searchParams.set("libraryName", library);
    url.searchParams.set("query", query);
    const body = await this.get(url.toString());
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new Context7UnparseableError(
        "context7 search response was not JSON",
        body.slice(0, 200),
      );
    }
    const results = (parsed as { results?: unknown }).results;
    if (!Array.isArray(results)) {
      throw new Context7UnparseableError(
        "context7 search response had no `results` array",
        body.slice(0, 200),
      );
    }
    if (results.length === 0) {
      throw new Context7NotFoundError(library);
    }
    // The context7 search mixes two kinds of candidate: a library's own
    // repository, which carries version tags, and a documentation website,
    // which usually carries none. The highest-ranked candidate is often the
    // website, and a candidate with no version leaves the record's version
    // null — which renders as a placeholder in the spec's `name@version`
    // form. So the resolution prefers the highest-ranked candidate that
    // reports a version, and the id, the version, and the surface all come
    // from that one candidate, so the artifact describes a single library.
    const candidates = results as Array<{ id?: unknown; versions?: unknown }>;
    const versionOf = (candidate: { versions?: unknown }): string[] =>
      Array.isArray(candidate.versions)
        ? candidate.versions.filter((v): v is string => typeof v === "string")
        : [];
    let chosen = candidates[0]!;
    let versions = versionOf(chosen);
    for (const candidate of candidates) {
      const candidateVersions = versionOf(candidate);
      if (candidateVersions.length > 0) {
        chosen = candidate;
        versions = candidateVersions;
        break;
      }
    }
    const id = typeof chosen.id === "string" ? chosen.id : null;
    if (id === null) {
      throw new Context7UnparseableError(
        "context7 search response's first result had no `id`",
        body.slice(0, 200),
      );
    }
    return { id, versions, matchCount: results.length };
  }

  /** Fetches the canonical documentation body for a resolved library id. */
  private async context(libraryId: string, query: string): Promise<string> {
    const url = new URL(`${this.apiBase}/v2/context`);
    url.searchParams.set("libraryId", libraryId);
    url.searchParams.set("query", query);
    url.searchParams.set("type", "txt");
    return await this.get(url.toString());
  }

  /** Issues one authenticated GET and returns the body, or throws a typed failure. */
  private async get(url: string): Promise<string> {
    let response: Context7FetchResponse;
    try {
      response = await this.fetchImpl(url, {
        headers: { Authorization: `Bearer ${this.apiKey}` },
      });
    } catch (err) {
      throw new Context7UnavailableError(
        `context7 request failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new Context7UnauthenticatedError();
    }
    if (!response.ok) {
      throw new Context7UnavailableError(
        `context7 request failed with status ${response.status}`,
      );
    }
    return await response.text();
  }
}

// Fixture-backed client. Returns deterministic values for known libraries
// and raises `Context7NotFoundError` for everything else, mirroring the live
// client's contract. Used in tests that drive the research subgraph without
// a real API key.
export class FixtureContext7Client implements Context7Client {
  async query(library: string): Promise<Context7Library> {
    const fixtures: Record<string, Context7Library> = {
      "tanstack-query": {
        context7_id: "/tanstack/query",
        version: "5.0.0",
        surface: "useQuery, useMutation, QueryClient",
        source_url: null,
        candidate_count: 1,
      },
    };
    const found = fixtures[library];
    if (found === undefined) throw new Context7NotFoundError(library);
    return found;
  }
}

// The client the factory returns when no credential is configured. Every
// call raises `Context7UnauthenticatedError`. The production factory must
// never return the fixture: a fabricated all-null record reads to a caller
// exactly like "the library has no surface", which is the failure mode this
// seam exists to eliminate.
export class UnauthenticatedContext7Client implements Context7Client {
  async query(_library: string, _query?: string): Promise<Context7Library> {
    throw new Context7UnauthenticatedError();
  }
}

// Factory — chosen by the dispatch primitive based on env presence.
export function createContext7Client(): Context7Client {
  const key = process.env.CONTEXT7_API_KEY;
  if (!key) return new UnauthenticatedContext7Client();
  const base = process.env.CONTEXT7_API_BASE ?? CONTEXT7_API_BASE;
  return new HttpContext7Client(key, base);
}
