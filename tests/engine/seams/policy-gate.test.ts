// Ticket 01 seam tests: `PolicyGate`. The gate answers `allow(op)` with
// allow/deny/ask; ticket 12 lands the config-driven default implementation.
// These tests pin the verdict vocabulary, the deny/ask error types, the
// allow-all default, and the config schema.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

import {
  PolicyGateConfigSchema,
  PolicyDeniedError,
  allowAllGate,
  defaultPolicyGate,
  evaluateVerdict,
  guard,
  type PolicyGate,
} from "../../../lib/engine/seams/policy-gate.ts";
import { LocalWorkspace } from "../../../lib/engine/seams/workspace/local.ts";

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

test("policy-gate seam: defaultPolicyGate denies web_search when webSearch opt-in is absent (ADR-0017)", () => {
  // The `webSearch` config field is opt-in (ADR-0017). A gate built from
  // a config that omits the field denies `web_search` calls; the seam
  // never reaches the network. This is the engine's
  // `lib/engine/seams/policy-gate.ts` opt-in posture mirrored by the
  // partial read-only MCP bridge (ticket 03).
  const gate = defaultPolicyGate({ allowCommands: ["npm test"] });
  const verdict = gate.allow({ tool: "web_search" });
  assert.notEqual(verdict, true, "web_search without opt-in must NOT be allowed");
  if (typeof verdict === "object") {
    assert.equal(verdict.allow, false);
    assert.equal(verdict.kind, "deny");
    assert.match(verdict.reason, /web_search is disabled/);
  }
});

test("policy-gate seam: defaultPolicyGate allows web_search when webSearch: true is set (ADR-0017)", () => {
  const gate = defaultPolicyGate({ webSearch: true });
  assert.equal(gate.allow({ tool: "web_search" }), true);
});

test("policy-gate seam: defaultPolicyGate(null) falls through to allowAllGate (pre-ticket-12 behaviour)", () => {
  // A null / undefined config returns allowAllGate (the pre-ticket-12
  // default), which allows every op including web_search. Production
  // callers always pass a config; this is the no-config safety net.
  const gate = defaultPolicyGate(null);
  assert.equal(gate, allowAllGate);
  assert.equal(gate.allow({ tool: "web_search" }), true);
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

test("policy-gate: defaultPolicyGate denies a non-allowlisted command, allows allowlisted ones", () => {
  const gate = defaultPolicyGate({
    allowCommands: ["npm test", "npm run typecheck", "node", "tsx"],
  });
  // Allowlisted commands pass, including with extra args.
  assert.equal(gate.allow({ tool: "run", command: "npm test" }), true);
  assert.equal(gate.allow({ tool: "run", command: "npm test -- --reporter=dot" }), true);
  assert.equal(gate.allow({ tool: "run", command: "npm run typecheck" }), true);
  assert.equal(gate.allow({ tool: "run", command: "node script.ts" }), true);
  assert.equal(gate.allow({ tool: "run", command: "tsx --test x.test.ts" }), true);
  // A denied command carries a typed refusal naming the allowlist.
  const denied = gate.allow({ tool: "run", command: "npm install" });
  assert.ok(typeof denied === "object" && denied.allow === false);
  if (typeof denied === "object" && !denied.allow) {
    assert.equal(denied.kind, "deny");
    assert.match(denied.reason, /npm install/i);
  }
});

test("policy-gate: defaultPolicyGate denies accesses outside allowlisted path prefixes", () => {
  const gate = defaultPolicyGate({ allowPaths: [".scratch"] });
  assert.equal(gate.allow({ tool: "apply_patch", path: ".scratch/todo-app/spec.md" }), true);
  assert.equal(gate.allow({ tool: "read_file", path: ".scratch/vercel-langgraph/issues/12.md" }), true);
  // A write to /etc/passwd is outside every allowlisted prefix.
  const denied = gate.allow({ tool: "write_file", path: "/etc/passwd" });
  assert.ok(typeof denied === "object" && denied.allow === false);
  if (typeof denied === "object" && !denied.allow) {
    assert.equal(denied.kind, "deny");
    assert.match(denied.reason, /etc\/passwd/);
  }
});

test("policy-gate: defaultPolicyGate denies oversized outputs and over-long durations", () => {
  const gate = defaultPolicyGate({ maxOutputBytes: 1_000_000, maxRunDurationMs: 60_000 });
  const sizeDenied = gate.allow({ tool: "read_file", path: "src/index.ts", sizeBytes: 5_000_000 });
  assert.ok(typeof sizeDenied === "object" && sizeDenied.allow === false);
  if (typeof sizeDenied === "object" && !sizeDenied.allow) {
    assert.match(sizeDenied.reason, /exceeds configured max/);
  }
  const durationDenied = gate.allow({ tool: "run", command: "npm test", durationMs: 120_000 });
  assert.ok(typeof durationDenied === "object" && durationDenied.allow === false);
  if (typeof durationDenied === "object" && !durationDenied.allow) {
    assert.match(durationDenied.reason, /exceeds configured max/);
  }
  // Under the limits the same ops pass.
  assert.equal(gate.allow({ tool: "read_file", path: "src/index.ts", sizeBytes: 100 }), true);
  assert.equal(gate.allow({ tool: "run", command: "npm test", durationMs: 1_000 }), true);
});

test("policy-gate: an unconfigured default gate is allow-all; a config with only some dimensions leaves the rest open", () => {
  assert.equal(defaultPolicyGate(undefined).allow({ tool: "run", command: "rm -rf /" }), true);
  // allowCommands configured, but no path allowlist -> paths unrestricted.
  const commandsOnly = defaultPolicyGate({ allowCommands: ["npm test"] });
  assert.equal(commandsOnly.allow({ tool: "run", command: "npm test" }), true);
  assert.equal(commandsOnly.allow({ tool: "apply_patch", path: "/etc/passwd" }), true);
});

test("policy-gate: guard wraps a tool execute — deny throws PolicyDeniedError before the body runs", async () => {
  const gate = defaultPolicyGate({ allowCommands: ["npm test"] });
  let ran = false;
  const definition = {
    name: "run_tests",
    execute: () => {
      ran = true;
      return "ok";
    },
  };
  const execute = guard(gate, definition);
  // Denied: the underlying execute never runs; a typed PolicyDeniedError surfaces.
  await assert.rejects(
    async () => execute({ command: "npm install" }),
    (err: unknown) => {
      assert.ok(err instanceof PolicyDeniedError);
      assert.equal(err.kind, "deny");
      assert.equal(err.op.tool, "run_tests");
      assert.equal(err.op.command, "npm install");
      return true;
    },
  );
  assert.equal(ran, false);
  // Allowed: falls through to the underlying execute.
  assert.equal(await execute({ command: "npm test" }), "ok");
  assert.equal(ran, true);
});

test("policy-gate: oversized workspace reads are truncated (maxReadBytes)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-policy-truncate-"));
  try {
    writeFileSync(join(dir, "big.txt"), "x".repeat(10_000), "utf8");
    const ws = new LocalWorkspace({
      cwd: dir,
      policyGate: defaultPolicyGate(undefined),
      config: { kind: "local", maxReadBytes: 128 },
    });
    const content = await ws.readFile("big.txt");
    assert.equal(content.length, 128);
    assert.ok(content.endsWith("x".repeat(60)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});