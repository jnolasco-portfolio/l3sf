// Context7 client seam (ADR-0017). The dsf-research sub-skill calls
// `context7_query` to resolve library metadata: context7_id, version,
// API surface. The seam reads `CONTEXT7_API_KEY` (the standard context7 env
// var — no DSF prefix) to authenticate requests.
//
// Two implementations exist:
// - `HttpContext7Client`: real HTTP client against the context7 API.
// - `FixtureContext7Client`: deterministic fixture-backed client for tests.
//
// The dispatch primitive wires the appropriate implementation based on
// whether `CONTEXT7_API_KEY` is set; the fixture is the fallback so the
// runtime never crashes when the key is missing — research simply returns
// `context7_id: null` per ADR-0017's failure-mode contract.
import { z } from "../../../lib/zod.ts";

export const Context7LibrarySchema = z.object({
  context7_id: z.string().nullable(),
  version: z.string().nullable(),
  surface: z.string().nullable(),
});

export type Context7Library = z.infer<typeof Context7LibrarySchema>;

export interface Context7Client {
  query(library: string, query?: string): Promise<Context7Library>;
}

// Throws when the configured client cannot authenticate.
export class Context7UnavailableError extends Error {
  constructor() {
    super("context7 service unavailable — check CONTEXT7_API_KEY");
    this.name = "Context7UnavailableError";
  }
}

// Real HTTP client. Reads `CONTEXT7_API_KEY` from the process environment;
// uses `CONTEXT7_API_BASE` when set (standard context7 env var), falling
// back to the production base.
export class HttpContext7Client implements Context7Client {
  private readonly apiKey: string;
  private readonly apiBase: string;

  constructor(apiKey: string, apiBase: string = "https://api.context7.com") {
    this.apiKey = apiKey;
    this.apiBase = apiBase;
  }

  async query(library: string, query?: string): Promise<Context7Library> {
    const url = new URL(`${this.apiBase}/resolve`);
    url.searchParams.set("library", library);
    if (query) url.searchParams.set("query", query);

    const resp = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${this.apiKey}` },
    });

    if (!resp.ok) {
      throw new Context7UnavailableError();
    }

    const body = (await resp.json()) as Record<string, unknown>;
    return {
      context7_id: (body.id as string | undefined) ?? null,
      version: (body.version as string | undefined) ?? null,
      surface: (body.surface as string | undefined) ?? null,
    };
  }
}

// Fixture-backed client. Returns deterministic values for known libraries
// and null for everything else; used in tests that drive the research
// subgraph without a real API key.
export class FixtureContext7Client implements Context7Client {
  async query(library: string): Promise<Context7Library> {
    // A small fixture set covers the happy-path tests.
    const fixtures: Record<string, Context7Library> = {
      "tanstack-query": {
        context7_id: "/tanstack/query",
        version: "5.0.0",
        surface: "useQuery, useMutation, QueryClient",
      },
    };
    return fixtures[library] ?? { context7_id: null, version: null, surface: null };
  }
}

// Factory — chosen by the dispatch primitive based on env presence.
export function createContext7Client(): Context7Client {
  const key = process.env.CONTEXT7_API_KEY;
  const base = process.env.CONTEXT7_API_BASE ?? "https://api.context7.com";
  if (!key) return new FixtureContext7Client();
  return new HttpContext7Client(key, base);
}