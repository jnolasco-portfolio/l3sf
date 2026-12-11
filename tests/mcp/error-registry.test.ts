// MCP error registry exhaustiveness test.
//
// Verifies that every error class the bridge is expected to handle has a
// registered mapper. A missing registration causes the error to fall
// through to `InternalError` — the safety net — but this test catches the
// gap at test time instead of silently losing the typed signal.

import { test } from "node:test";
import assert from "node:assert/strict";

import { ArtifactNotFoundError } from "../../lib/engine/seams/artifact-store/local.ts";
import {
  Context7NotFoundError,
  Context7UnauthenticatedError,
  Context7UnparseableError,
  Context7UnavailableError,
} from "../../lib/engine/seams/context7.ts";
import { PolicyDeniedError } from "../../lib/engine/seams/policy-gate.ts";
import { MissingSectionsError, MissingIntentError } from "../../lib/spec-workflow/refine.ts";
import { SpecNotFoundError } from "../../lib/spec-workflow/to-tickets.ts";
import {
  BridgeScopeError,
  InvalidParamsError,
  SpecWorkflowToolNotYetImplementedError,
  ToolNotAvailableError,
  mcpErrorRegistry,
} from "../../lib/mcp/server.ts";
import { BraveSearchUnavailableError } from "../../lib/engine/seams/web-search.ts";
import { WorkspaceEscapeError } from "../../lib/engine/seams/workspace/local.ts";

// The full list of error classes the bridge is expected to map. If a new
// seam error is thrown and not added here, the test fails — forcing the
// developer to decide: register it, or accept the InternalError fallback.
const EXPECTED_ERRORS = [
  // Bridge-internal errors.
  BridgeScopeError,
  ToolNotAvailableError,
  InvalidParamsError,
  SpecWorkflowToolNotYetImplementedError,
  // Seam errors.
  BraveSearchUnavailableError,
  Context7UnauthenticatedError,
  Context7NotFoundError,
  Context7UnparseableError,
  Context7UnavailableError,
  MissingSectionsError,
  MissingIntentError,
  SpecNotFoundError,
  PolicyDeniedError,
  WorkspaceEscapeError,
  ArtifactNotFoundError,
];

test("error-registry: every expected error class has a mapper", () => {
  const registered = mcpErrorRegistry.getAll();
  const registeredNames = new Set(registered.map(([Ctor]) => (Ctor as { name: string }).name));

  const missing: string[] = [];
  for (const Ctor of EXPECTED_ERRORS) {
    if (!registeredNames.has(Ctor.name)) {
      missing.push(Ctor.name);
    }
  }

  assert.deepEqual(
    missing,
    [],
    `these error classes have no registered mapper and will fall through to InternalError: ${missing.join(", ")}`,
  );
});

test("error-registry: known errors map to the correct payload", () => {
  const testCases: Array<{
    err: Error;
    expectedError: string;
    extra?: Record<string, unknown>;
  }> = [
    {
      err: new BridgeScopeError("TEST_CODE", "scope failed", { key: "val" }),
      expectedError: "TEST_CODE",
      extra: { message: "scope failed", key: "val" },
    },
    {
      err: new ToolNotAvailableError("skill_run"),
      expectedError: "ToolNotAvailable",
      extra: { tool: "skill_run" },
    },
    {
      err: new InvalidParamsError("missing path", "path"),
      expectedError: "InvalidParams",
      extra: { code: -32602, param: "path" },
    },
    {
      err: new SpecWorkflowToolNotYetImplementedError("l3sf_to_tickets"),
      expectedError: "NotYetImplemented",
      extra: { tool: "l3sf_to_tickets" },
    },
    {
      err: new BraveSearchUnavailableError(),
      expectedError: "BraveSearchUnavailable",
    },
    {
      err: new Context7UnauthenticatedError(),
      expectedError: "Context7Unauthenticated",
    },
    {
      err: new Context7NotFoundError("some-lib"),
      expectedError: "Context7NotFound",
      extra: { library: "some-lib" },
    },
    {
      err: new Context7UnparseableError("parse failed", "bad json"),
      expectedError: "Context7Unparseable",
      extra: { excerpt: "bad json" },
    },
    {
      err: new Context7UnavailableError(),
      expectedError: "Context7Unavailable",
    },
    {
      err: new MissingSectionsError(["problem_statement"]),
      expectedError: "MissingSections",
      extra: { missing: ["problem_statement"] },
    },
    {
      err: new MissingIntentError("/some/path"),
      expectedError: "MissingIntent",
      extra: { path: "/some/path" },
    },
    {
      err: new SpecNotFoundError("/missing/spec.md"),
      expectedError: "SpecNotFound",
      extra: { path: "/missing/spec.md" },
    },
    {
      err: new PolicyDeniedError({ tool: "web_search" }, "deny", "webSearch disabled"),
      expectedError: "PolicyDenied",
      extra: { kind: "deny" },
    },
    {
      err: new WorkspaceEscapeError("/etc/passwd", "/workspace"),
      expectedError: "WorkspaceEscape",
      extra: { path: "/etc/passwd" },
    },
    {
      err: new ArtifactNotFoundError("no-such-id"),
      expectedError: "ArtifactNotFound",
      extra: { artifact_id: "no-such-id" },
    },
  ];

  for (const { err, expectedError, extra } of testCases) {
    const mapper = mcpErrorRegistry.lookup(err);
    assert.notEqual(mapper, null, `${err.constructor.name} should have a mapper`);
    if (mapper === null) continue;

    const payload = mapper(err);
    assert.equal(payload.error, expectedError, `expected error "${expectedError}" for ${err.constructor.name}`);
    if (extra) {
      for (const [key, expectedValue] of Object.entries(extra)) {
        assert.deepEqual(payload[key], expectedValue, `expected payload.${key} to be ${expectedValue}`);
      }
    }
  }
});

test("error-registry: unknown error falls through to InternalError", () => {
  const err = new Error("something unexpected");
  const mapper = mcpErrorRegistry.lookup(err);
  assert.equal(mapper, null, "unknown errors should not have a mapper");
});
