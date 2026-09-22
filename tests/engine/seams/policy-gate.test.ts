// Ticket 01 seam tests: `PolicyGate`. The gate answers `allow(op)` with
// allow/deny/ask; ticket 12 lands the config-driven default implementation.
// These tests pin the verdict vocabulary, the deny/ask error types, the
// allow-all default, and the config schema.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

import {
  PolicyGateConfigSchema,
  PolicyDeniedError,
  allowAllGate,
  evaluateVerdict,
  type PolicyGate,
} from "../../../lib/engine/seams/policy-gate.ts";

test("policy-gate seam: allowAllGate allows every op", () => {
  assert.equal(allowAllGate.allow({ tool: "run", command: "rm -rf /" }), true);
  assert.equal(allowAllGate.allow({ tool: "read_file", path: "/etc/passwd" }), true);
});

test("policy-gate seam: config schema parses allowlists and rejects unknown keys", () => {
  const parsed = PolicyGateConfigSchema.parse({
    allowCommands: ["npm test", "node"],
    allowPaths: [".scratch"],
    maxOutputBytes: 1_000_000,
    maxRunDurationMs: 60_000,
  });
  assert.deepEqual(parsed.allowCommands, ["npm test", "node"]);
  assert.equal(parsed.maxRunDurationMs, 60_000);
  assert.throws(() => PolicyGateConfigSchema.parse({ nope: 1 }), z.ZodError);
});

test("policy-gate seam: evaluateVerdict maps booleans, denies, and asks", () => {
  const alwaysTrue: PolicyGate = { name: "true", allow: () => true };
  assert.deepEqual(evaluateVerdict(alwaysTrue, { tool: "run", command: "x" }), { allowed: true });

  const deny: PolicyGate = {
    name: "deny",
    allow: () => ({ allow: false, kind: "deny", reason: "blocked by allowlist" }),
  };
  const denied = evaluateVerdict(deny, { tool: "run", command: "curl" });
  assert.equal(denied.allowed, false);
  if (!denied.allowed) {
    assert.equal(denied.kind, "deny");
    assert.equal(denied.reason, "blocked by allowlist");
  }

  const ask: PolicyGate = {
    name: "ask",
    allow: () => ({ allow: false, kind: "ask", reason: "needs human decision" }),
  };
  const asked = evaluateVerdict(ask, { tool: "write", path: "/x" });
  assert.equal(asked.allowed, false);
  if (!asked.allowed) {
    assert.equal(asked.kind, "ask");
    assert.match(asked.reason, /human decision/);
  }
});

test("policy-gate seam: PolicyDeniedError carries kind + op for the tool-loop", () => {
  const err = new PolicyDeniedError(
    { tool: "run", command: "npm test" },
    "deny",
    "command not allowlisted",
  );
  assert.equal(err.kind, "deny");
  assert.equal(err.op.tool, "run");
  assert.match(err.message, /allowlisted/);
});