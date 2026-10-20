// Context7 seam tests (ADR-0017; ticket `dependency-resolution-grounding/01`).
//
// The seam's contract is: a package name resolves to a record carrying the
// library id, the version, a bounded canonical documentation excerpt, and
// the source URL that excerpt came from. Every failure mode is typed and
// distinguishable, and no failure yields a record whose fields are all null.
//
// The transport is injectable, so nothing here touches the network.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CONTEXT7_API_BASE,
  CONTEXT7_SURFACE_CHAR_LIMIT,
  Context7NotFoundError,
  Context7UnauthenticatedError,
  Context7UnparseableError,
  Context7UnavailableError,
  FixtureContext7Client,
  HttpContext7Client,
  UnauthenticatedContext7Client,
  createContext7Client,
  excerptSurface,
  sourceUrlOf,
  type Context7Fetch,
  type Context7FetchResponse,
} from "../../../lib/engine/seams/context7.ts";

interface RecordedRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

function jsonResponse(body: unknown, status = 200): Context7FetchResponse {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
    json: async () => JSON.parse(text) as unknown,
  };
}

function textResponse(body: string, status = 200): Context7FetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    json: async () => JSON.parse(body) as unknown,
  };
}

/**
 * A transport that answers the search endpoint with `searchBody` and the
 * context endpoint with `contextBody`, recording every request it saw.
 */
function makeTransport(opts: {
  searchBody?: unknown;
  contextBody?: string;
  searchStatus?: number;
  contextStatus?: number;
  failWith?: Error;
}): { fetch: Context7Fetch; requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = [];
  const fetch: Context7Fetch = async (url, init) => {
    requests.push({ url, headers: init.headers });
    if (opts.failWith !== undefined) throw opts.failWith;
    if (url.includes("/v2/libs/search")) {
      return opts.searchStatus !== undefined && opts.searchStatus !== 200
        ? jsonResponse({}, opts.searchStatus)
        : jsonResponse(
            opts.searchBody ?? {
              results: [
                {
                  id: "/expressjs/express",
                  title: "Express",
                  versions: ["v5.2.0", "v5.1.0"],
                },
              ],
            },
          );
    }
    if (url.includes("/v2/context")) {
      return opts.contextStatus !== undefined && opts.contextStatus !== 200
        ? textResponse("upstream error", opts.contextStatus)
        : textResponse(
            opts.contextBody ??
              "### express.static\n\nSource: https://github.com/expressjs/express/blob/master/express.md\n\nServes static files.",
          );
    }
    throw new Error(`unexpected url: ${url}`);
  };
  return { fetch, requests };
}

const ORIGINAL_KEY = process.env["CONTEXT7_API_KEY"];
const ORIGINAL_BASE = process.env["CONTEXT7_API_BASE"];

function setEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

// --- AC-1: a resolved record carries id, version, surface, source --------

test("context7 seam: a resolved record carries the id, version, surface, and source URL", async () => {
  const { fetch } = makeTransport({});
  const client = new HttpContext7Client("key", CONTEXT7_API_BASE, fetch);
  const record = await client.query("express", "serve static files");
  assert.equal(record.context7_id, "/expressjs/express");
  assert.equal(record.version, "v5.2.0", "the first reported version is the record's version");
  assert.ok(record.surface !== null && record.surface.length > 0, "surface is non-empty");
  assert.equal(
    record.source_url,
    "https://github.com/expressjs/express/blob/master/express.md",
  );
});

// --- AC-2: no versions means a null version, not an invented one ---------

test("context7 seam: a library with no versions reports a null version and keeps every other field", async () => {
  const { fetch } = makeTransport({
    searchBody: { results: [{ id: "/some/lib", title: "Some Lib", versions: [] }] },
  });
  const client = new HttpContext7Client("key", CONTEXT7_API_BASE, fetch);
  const record = await client.query("some-lib", "anything");
  assert.equal(record.version, null, "the seam never invents a version");
  assert.equal(record.context7_id, "/some/lib");
  assert.ok(record.surface !== null && record.surface.length > 0);
  assert.ok(record.source_url !== null);
});

// --- AC-3: the request shape is the live service's shape -----------------

test("context7 seam: resolving issues a search request then a context request against the live base", async () => {
  const { fetch, requests } = makeTransport({});
  const client = new HttpContext7Client("key", CONTEXT7_API_BASE, fetch);
  await client.query("express", "serve static files");

  assert.equal(requests.length, 2, "a resolve is a search followed by a context fetch");

  const search = new URL(requests[0]!.url);
  assert.ok(search.pathname.endsWith("/v2/libs/search"), `unexpected path ${search.pathname}`);
  assert.equal(search.searchParams.get("libraryName"), "express");
  assert.equal(search.searchParams.get("query"), "serve static files");
  assert.equal(search.origin + search.pathname.replace(/\/v2\/libs\/search$/, ""), CONTEXT7_API_BASE);
  assert.equal(requests[0]!.headers["Authorization"], "Bearer key");

  const context = new URL(requests[1]!.url);
  assert.ok(context.pathname.endsWith("/v2/context"), `unexpected path ${context.pathname}`);
  assert.equal(context.searchParams.get("libraryId"), "/expressjs/express");
  assert.equal(context.searchParams.get("query"), "serve static files");
});

test("context7 seam: a resolve with no query falls back to the package name as the query", async () => {
  const { fetch, requests } = makeTransport({});
  const client = new HttpContext7Client("key", CONTEXT7_API_BASE, fetch);
  await client.query("express");
  assert.equal(new URL(requests[0]!.url).searchParams.get("query"), "express");
  assert.equal(new URL(requests[1]!.url).searchParams.get("query"), "express");
});

test("context7 seam: a configured base is honoured", async () => {
  const { fetch, requests } = makeTransport({});
  const client = new HttpContext7Client("key", "https://example.test/api/", fetch);
  await client.query("express", "q");
  assert.ok(requests[0]!.url.startsWith("https://example.test/api/v2/libs/search"));
});

// --- AC-5: a transport failure is typed ----------------------------------

test("context7 seam: a transport failure raises Context7UnavailableError", async () => {
  const { fetch } = makeTransport({ failWith: new Error("getaddrinfo ENOTFOUND") });
  const client = new HttpContext7Client("key", CONTEXT7_API_BASE, fetch);
  await assert.rejects(
    () => client.query("express", "q"),
    (err: unknown) => err instanceof Context7UnavailableError,
    "a DNS failure must surface as the seam's own typed error, not an opaque TypeError",
  );
});

test("context7 seam: a non-success status raises Context7UnavailableError", async () => {
  const { fetch } = makeTransport({ searchStatus: 500 });
  const client = new HttpContext7Client("key", CONTEXT7_API_BASE, fetch);
  await assert.rejects(
    () => client.query("express", "q"),
    (err: unknown) => err instanceof Context7UnavailableError,
  );
});

// --- AC-6: not-found is distinct from transport failure ------------------

test("context7 seam: a search with no results raises Context7NotFoundError", async () => {
  const { fetch } = makeTransport({ searchBody: { results: [] } });
  const client = new HttpContext7Client("key", CONTEXT7_API_BASE, fetch);
  await assert.rejects(
    () => client.query("nope", "q"),
    (err: unknown) => err instanceof Context7NotFoundError,
  );
});

test("context7 seam: not-found and transport failure are different error types", () => {
  assert.ok(!(new Context7NotFoundError("x") instanceof Context7UnavailableError));
  assert.ok(!(new Context7UnavailableError() instanceof Context7NotFoundError));
});

// --- AC-7: unauthenticated is distinct ------------------------------------

test("context7 seam: a 401 response raises Context7UnauthenticatedError", async () => {
  const { fetch } = makeTransport({ searchStatus: 401 });
  const client = new HttpContext7Client("key", CONTEXT7_API_BASE, fetch);
  await assert.rejects(
    () => client.query("express", "q"),
    (err: unknown) => err instanceof Context7UnauthenticatedError,
  );
});

test("context7 seam: a 403 response raises Context7UnauthenticatedError", async () => {
  const { fetch } = makeTransport({ contextStatus: 403 });
  const client = new HttpContext7Client("key", CONTEXT7_API_BASE, fetch);
  await assert.rejects(
    () => client.query("express", "q"),
    (err: unknown) => err instanceof Context7UnauthenticatedError,
  );
});

// --- AC-8: an unrecognised body is typed and carries an excerpt ----------

test("context7 seam: a non-JSON search body raises Context7UnparseableError with an excerpt", async () => {
  const broken: Context7Fetch = async (url) => {
    if (url.includes("/v2/libs/search")) return textResponse("<html>gateway</html>");
    return textResponse("irrelevant");
  };
  const client = new HttpContext7Client("key", CONTEXT7_API_BASE, broken);
  await assert.rejects(
    () => client.query("express", "q"),
    (err: unknown) =>
      err instanceof Context7UnparseableError && err.excerpt.includes("<html>"),
  );
});

test("context7 seam: a search body with no results array raises Context7UnparseableError", async () => {
  const broken: Context7Fetch = async () => jsonResponse({ something: "else" });
  const client = new HttpContext7Client("key", CONTEXT7_API_BASE, broken);
  await assert.rejects(
    () => client.query("express", "q"),
    (err: unknown) => err instanceof Context7UnparseableError,
  );
});

// --- AC-9: the surface excerpt is bounded --------------------------------

test("context7 seam: the surface excerpt is bounded by the pinned limit", async () => {
  const long = "x".repeat(CONTEXT7_SURFACE_CHAR_LIMIT * 3);
  const { fetch } = makeTransport({ contextBody: long });
  const client = new HttpContext7Client("key", CONTEXT7_API_BASE, fetch);
  const record = await client.query("express", "q");
  assert.ok(record.surface !== null);
  assert.ok(
    record.surface.length <= CONTEXT7_SURFACE_CHAR_LIMIT + 1,
    `surface length ${record.surface.length} exceeds the bound ${CONTEXT7_SURFACE_CHAR_LIMIT}`,
  );
});

test("context7 seam: excerptSurface trims and bounds", () => {
  assert.equal(excerptSurface("  hi  "), "hi");
  const bounded = excerptSurface("y".repeat(50), 10);
  assert.equal(bounded.length, 11, "the bound plus the ellipsis");
});

// --- AC-10: an ambiguous resolution is visible --------------------------

test("context7 seam: an ambiguous resolution reports how many candidates matched", async () => {
  const { fetch } = makeTransport({
    searchBody: {
      results: [
        { id: "/websites/expressjs", title: "Express", versions: [] },
        { id: "/expressjs/express", title: "Express", versions: ["v5.2.0"] },
        { id: "/websites/expressjs_es", title: "Express es", versions: [] },
      ],
    },
  });
  const client = new HttpContext7Client("key", CONTEXT7_API_BASE, fetch);
  const record = await client.query("express", "q");
  assert.equal(
    record.context7_id,
    "/expressjs/express",
    "the highest-ranked candidate that reports a version wins (ticket 08)",
  );
  assert.equal(record.candidate_count, 3, "the caller can see the resolution was ambiguous");
});

// --- a resolved library with no documentation ----------------------------

test("context7 seam: an empty context body yields a null surface and a complete record", async () => {
  const { fetch } = makeTransport({ contextBody: "   " });
  const client = new HttpContext7Client("key", CONTEXT7_API_BASE, fetch);
  const record = await client.query("express", "q");
  assert.equal(record.surface, null, "no documentation means no surface");
  assert.equal(record.context7_id, "/expressjs/express", "the rest of the record is still complete");
  assert.equal(record.version, "v5.2.0");
});

// --- the fixture double and the factory ----------------------------------

test("context7 seam: the fixture client resolves a known library and rejects an unknown one", async () => {
  const client = new FixtureContext7Client();
  const record = await client.query("tanstack-query");
  assert.equal(record.context7_id, "/tanstack/query");
  await assert.rejects(
    () => client.query("not-in-the-fixture"),
    (err: unknown) => err instanceof Context7NotFoundError,
    "the fixture mirrors the live client's not-found contract",
  );
});

test("context7 seam: the factory returns the unauthenticated client when no key is set", async () => {
  setEnv("CONTEXT7_API_KEY", undefined);
  const client = createContext7Client();
  assert.ok(
    !(client instanceof FixtureContext7Client),
    "production wiring must never return the fixture",
  );
  assert.ok(client instanceof UnauthenticatedContext7Client);
  await assert.rejects(
    () => client.query("express", "q"),
    (err: unknown) => err instanceof Context7UnauthenticatedError,
    "a missing credential must surface, not fabricate an all-null record",
  );
});

test("context7 seam: the factory returns the HTTP client when a key is set", () => {
  setEnv("CONTEXT7_API_KEY", "test-key-not-real");
  setEnv("CONTEXT7_API_BASE", undefined);
  const client = createContext7Client();
  assert.ok(client instanceof HttpContext7Client);
});

// --- helpers -------------------------------------------------------------

test("context7 seam: sourceUrlOf reads the first source attribution", () => {
  assert.equal(
    sourceUrlOf("blah\n\nSource: https://example.test/a.md\n\nmore\nSource: https://example.test/b.md"),
    "https://example.test/a.md",
  );
  assert.equal(sourceUrlOf("no attribution here"), null);
});

test.after(() => {
  setEnv("CONTEXT7_API_KEY", ORIGINAL_KEY);
  setEnv("CONTEXT7_API_BASE", ORIGINAL_BASE);
});

// --- the version comes from a candidate that reports one (ticket
// `dependency-resolution-grounding/08`) ----------------------------------
//
// The context7 search mixes a library's repository, which carries version
// tags, with a documentation website, which usually carries none. The
// highest-ranked candidate is often the website, and a candidate with no
// version leaves the record's version null — which renders as a
// placeholder in the spec's `name@version` form.

test("context7 seam: a versionless top candidate loses to a candidate that reports a version", async () => {
  const { fetch } = makeTransport({
    searchBody: {
      results: [
        { id: "/websites/expressjs", title: "Express", versions: [] },
        { id: "/expressjs/express", title: "Express", versions: ["v5.2.0", "v5.1.0"] },
      ],
    },
  });
  const client = new HttpContext7Client("key", CONTEXT7_API_BASE, fetch);
  const record = await client.query("express", "serve static assets");
  assert.equal(record.context7_id, "/expressjs/express", "the versioned candidate wins");
  assert.equal(record.version, "v5.2.0");
  assert.equal(record.candidate_count, 2, "the ambiguity stays visible");
});

test("context7 seam: the id, the version, and the surface come from one candidate", async () => {
  const { fetch, requests } = makeTransport({
    searchBody: {
      results: [
        { id: "/websites/expressjs", title: "Express", versions: [] },
        { id: "/expressjs/express", title: "Express", versions: ["v5.2.0"] },
      ],
    },
  });
  const client = new HttpContext7Client("key", CONTEXT7_API_BASE, fetch);
  const record = await client.query("express", "serve static files");
  // The context request must name the chosen candidate's id, so the surface
  // and the version describe the same library.
  const context = new URL(requests[1]!.url);
  assert.equal(context.searchParams.get("libraryId"), record.context7_id);
});

test("context7 seam: when no candidate reports a version the top candidate wins with a null version", async () => {
  const { fetch } = makeTransport({
    searchBody: {
      results: [
        { id: "/websites/expressjs", title: "Express" },
        { id: "/expressjs/express", title: "Express" },
      ],
    },
  });
  const client = new HttpContext7Client("key", CONTEXT7_API_BASE, fetch);
  const record = await client.query("express", "serve static files");
  assert.equal(record.context7_id, "/websites/expressjs", "the top candidate wins");
  assert.equal(record.version, null);
  assert.ok(record.surface !== null && record.surface.length > 0, "the record is still complete");
});
