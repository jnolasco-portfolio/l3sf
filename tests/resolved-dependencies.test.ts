// The durable dependency artifact (ticket
// `dependency-resolution-grounding/05`).
//
// The research phase used to discard the context7 result, so the spec's
// `## External Dependencies` section kept the intent's bare bullets and
// every downstream reader had to re-derive the library's surface at
// implementation time, inside the implement dispatch's step budget.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  RESOLVED_SURFACE_CHAR_LIMIT,
  UNRESOLVED_REMEDY,
  parseDependencyBullet,
  parseResolvedDependencies,
  renderResolvedDependencies,
  truncateSurface,
  type ResolvedDependency,
} from "../lib/resolved-dependencies.ts";

const RESOLVED: ResolvedDependency = {
  name: "express",
  version: "5.3.0",
  context7_id: "/expressjs/express",
  surface: "express.static(root, options) -> express.staticMiddleware",
  source_url: "https://github.com/expressjs/express/blob/master/express.md",
  why: "serve static assets",
  resolved: true,
};

// --- the renderer ---------------------------------------------------------

test("resolved dependencies: a resolved entry carries version, id, surface, and source", () => {
  const rendered = renderResolvedDependencies([RESOLVED]);
  assert.match(rendered, /- express@5\.3\.0 \(\/expressjs\/express\): serve static assets/);
  assert.match(rendered, /surface: express\.static\(root, options\)/);
  assert.match(rendered, /source: https:\/\/github\.com\/expressjs\/express/);
});

test("resolved dependencies: an unresolved entry is marked and names the remedy", () => {
  const rendered = renderResolvedDependencies([
    { ...RESOLVED, resolved: false, version: null, context7_id: null, surface: null, source_url: null },
  ]);
  assert.match(rendered, /- express - unresolved:/);
  assert.ok(
    rendered.includes(UNRESOLVED_REMEDY),
    "an unresolved dependency must name what the implement role does instead",
  );
});

test("resolved dependencies: a resolved library with no documentation is distinct from an unresolved one", () => {
  const rendered = renderResolvedDependencies([
    { ...RESOLVED, surface: null, source_url: null },
  ]);
  assert.match(rendered, /- express@5\.3\.0 \(\/expressjs\/express\)/, "the library still resolved");
  assert.match(rendered, /surface: unresolved -/);
  assert.ok(rendered.includes(UNRESOLVED_REMEDY));
});

test("resolved dependencies: the rendered surface is bounded", () => {
  const rendered = renderResolvedDependencies([
    { ...RESOLVED, surface: "x".repeat(RESOLVED_SURFACE_CHAR_LIMIT * 4) },
  ]);
  const surfaceLine = rendered.split("\n").find((l: string) => l.trim().startsWith("surface:"));
  assert.ok(surfaceLine !== undefined);
  assert.ok(
    surfaceLine.length <= RESOLVED_SURFACE_CHAR_LIMIT + 1 + "    surface: ".length,
    `the rendered surface line is ${surfaceLine.length} chars, over the bound`,
  );
});

test("resolved dependencies: truncateSurface trims and bounds", () => {
  assert.equal(truncateSurface("  hi  "), "hi");
  const bounded = truncateSurface("y".repeat(50), 10);
  assert.equal(bounded.length, 11, "the bound plus the ellipsis");
});

// --- the parser (the round trip is the contract) -------------------------

test("resolved dependencies: the renderer round-trips through the parser", () => {
  const records: ResolvedDependency[] = [
    RESOLVED,
    { ...RESOLVED, name: "zod", version: "4.6.7", context7_id: "/colinhacks/zod", why: null },
    { ...RESOLVED, name: "no-doc", surface: null, source_url: null, why: null },
    { ...RESOLVED, name: "missing", resolved: false, version: null, context7_id: null, surface: null, source_url: null, why: null },
  ];
  const parsed = parseResolvedDependencies(renderResolvedDependencies(records));
  assert.equal(parsed.length, 4);
  assert.equal(parsed[0]!.name, "express");
  assert.equal(parsed[0]!.version, "5.3.0");
  assert.equal(parsed[0]!.context7_id, "/expressjs/express");
  assert.equal(parsed[0]!.surface, RESOLVED.surface);
  assert.equal(parsed[0]!.source_url, RESOLVED.source_url);
  assert.equal(parsed[0]!.why, "serve static assets");
  assert.equal(parsed[1]!.name, "zod");
  assert.equal(parsed[1]!.why, null);
  assert.equal(parsed[2]!.name, "no-doc");
  assert.equal(parsed[2]!.resolved, true, "a library with no documentation still resolved");
  assert.equal(parsed[2]!.surface, null);
  assert.equal(parsed[3]!.name, "missing");
  assert.equal(parsed[3]!.resolved, false, "an unresolved dependency did not resolve");
});

test("resolved dependencies: the parser reads the pre-existing spec form", () => {
  // The spec's dependency section has always carried
  // `name@version (context7_id): why` lines, written by the on-engine
  // refine role. The parser must still read them.
  const parsed = parseResolvedDependencies(
    "- tanstack-query@5.0.0 (/tanstack/query): Query library for data fetching\n" +
      "- zod@3.23.8 (/zod/zod): Runtime type checking\n",
  );
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0]!.name, "tanstack-query");
  assert.equal(parsed[0]!.version, "5.0.0");
  assert.equal(parsed[0]!.context7_id, "/tanstack/query");
  assert.equal(parsed[0]!.why, "Query library for data fetching");
  assert.equal(parsed[1]!.name, "zod");
});

// --- the bullet parser ----------------------------------------------------

test("resolved dependencies: a bare bullet yields the package name", () => {
  assert.deepEqual(parseDependencyBullet("zod"), { name: "zod", why: null });
});

test("resolved dependencies: a bullet with a rationale yields name and why", () => {
  assert.deepEqual(parseDependencyBullet("zod: runtime type checking"), {
    name: "zod",
    why: "runtime type checking",
  });
});

test("resolved dependencies: an already-resolved bullet yields the package name, not the whole bullet", () => {
  const parsed = parseDependencyBullet("tanstack-query@5.0.0 (/tanstack/query): Query library");
  assert.equal(parsed.name, "tanstack-query");
  assert.equal(parsed.why, "Query library");
});

test("resolved dependencies: a prose name with spaces round-trips", () => {
  const records: ResolvedDependency[] = [
    { ...RESOLVED, name: "l3sf runtime", why: "the runtime" },
  ];
  const parsed = parseResolvedDependencies(renderResolvedDependencies(records));
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]!.name, "l3sf runtime");
  assert.equal(parsed[0]!.version, "5.3.0");
  assert.equal(parsed[0]!.why, "the runtime");
});

test("resolved dependencies: a prose bullet keeps its rationale", () => {
  assert.deepEqual(parseDependencyBullet("l3sf runtime: the runtime"), {
    name: "l3sf runtime",
    why: "the runtime",
  });
});

test("resolved dependencies: a multi-line surface is collapsed to one line", () => {
  const multi = "### Create a basic Express web server\n\nSource: https://example.test/a.md\n\nInitializes the app.\n";
  const rendered = renderResolvedDependencies([{ ...RESOLVED, surface: multi }]);
  const surfaceLines = rendered.split("\n").filter((l) => l.trim().startsWith("surface:"));
  assert.equal(surfaceLines.length, 1, "the surface must occupy exactly one line");
  assert.ok(!surfaceLines[0]!.includes("\n"));
  // The round trip must recover the whole excerpt, not just its first line.
  const parsed = parseResolvedDependencies(rendered);
  assert.ok(parsed[0]!.surface !== null);
  assert.ok(
    parsed[0]!.surface!.includes("Initializes the app."),
    "the collapsed excerpt must still carry the whole body",
  );
});
