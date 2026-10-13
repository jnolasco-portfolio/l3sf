// Web-search seam tests (ADR-0017, ticket 04 — fabricated-web-search-provenance).
//
// `createBraveSearchClient()` must return a client whose `search()` method
// throws `BraveSearchUnavailableError` when `BRAVE_SEARCH_API_KEY` is unset.
// Returning the fixture-backed client here would silently fabricate a
// successful `[]` response, allowing downstream research counters to
// increment with zero queries actually performed.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  BraveSearchUnavailableError,
  FixtureBraveSearchClient,
  createBraveSearchClient,
} from "../../../lib/engine/seams/web-search.ts";

// Snapshot the original env so each test can mutate and restore without
// leaking the key (or its absence) into the next run.
const ORIGINAL_KEY = process.env["BRAVE_SEARCH_API_KEY"];

function setKey(value: string | undefined): void {
  if (value === undefined) {
    delete process.env["BRAVE_SEARCH_API_KEY"];
  } else {
    process.env["BRAVE_SEARCH_API_KEY"] = value;
  }
}

test("web-search seam: createBraveSearchClient throws on search when BRAVE_SEARCH_API_KEY is unset", async () => {
  setKey(undefined);
  const client = createBraveSearchClient();
  await assert.rejects(
    () => client.search("any query", 5),
    (err: unknown) => err instanceof BraveSearchUnavailableError,
    "unset key must surface BraveSearchUnavailableError, not fabricate a [] result",
  );
});

test("web-search seam: createBraveSearchClient does not return the FixtureBraveSearchClient when key is unset", async () => {
  setKey(undefined);
  const client = createBraveSearchClient();
  assert.ok(
    !(client instanceof FixtureBraveSearchClient),
    "production wiring must never return FixtureBraveSearchClient (test-injection only — ADR-0017 / QA bug 04)",
  );
});

test("web-search seam: createBraveSearchClient throws on every call while the key is unset", async () => {
  setKey(undefined);
  const client = createBraveSearchClient();
  // The throwing-client invariant is per-call, not per-instance. Two calls
  // back-to-back must both throw; the counter at the call site stays at 0.
  for (let i = 0; i < 3; i += 1) {
    await assert.rejects(
      () => client.search(`query-${i}`, 3),
      (err: unknown) => err instanceof BraveSearchUnavailableError,
      `call ${i} must throw BraveSearchUnavailableError`,
    );
  }
});

test("web-search seam: createBraveSearchClient returns an HttpBraveSearchClient when the key is set", async () => {
  setKey("test-key-not-real");
  const client = createBraveSearchClient();
  // We do NOT exercise the network here — the factory contract only promises
  // the live key returns the HTTP client. Calling `search()` would hit the
  // real Brave endpoint and fail; the seam's network path is covered by
  // integration tests in tests/mcp/server.test.ts.
  assert.ok(
    client.constructor.name === "HttpBraveSearchClient",
    `set key must return HttpBraveSearchClient; got ${client.constructor.name}`,
  );
});

test.after(() => {
  setKey(ORIGINAL_KEY);
});