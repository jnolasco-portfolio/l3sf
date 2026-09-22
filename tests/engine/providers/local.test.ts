// Ticket 01: LocalProvider — the default worker carrier that replaces the
// retired opencode provider. Contract mirrors what the opencode provider
// pinned (same argv shape, same @file long-prompt handling, same
// OPENCODE_BIN_NOT_FOUND refusal code) minus the PATH discovery: a missing
// binary refuses loudly instead of searching the host, so `dsf boot-check`
// never depends on an external binary.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  localProvider,
  WorkerBinaryNotFound,
} from "../../../lib/engine/providers/local.ts";
import { resolveProvider } from "../../../lib/engine/providers/types.ts";

function withEnv(key: string, value: string | undefined, fn: () => void): void {
  const original = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  try {
    fn();
  } finally {
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  }
}

test("localProvider: resolveBinary honours OPENCODE_BIN env override", () => {
  withEnv("OPENCODE_BIN", "/opt/dsf/bin/worker", () => {
    const resolved = localProvider.resolveBinary({});
    assert.equal(resolved, "/opt/dsf/bin/worker");
  });
});

test("localProvider: resolveBinary ignores empty OPENCODE_BIN and refuses", () => {
  withEnv("OPENCODE_BIN", "", () => {
    assert.throws(
      () => localProvider.resolveBinary({}),
      (err: unknown) => {
        assert.ok(err instanceof WorkerBinaryNotFound);
        assert.equal((err as { code: string }).code, "OPENCODE_BIN_NOT_FOUND");
        return true;
      },
    );
  });
});

test("localProvider: resolveBinary throws WorkerBinaryNotFound when nothing is configured (no PATH discovery)", () => {
  // There is NO `which opencode` fallback anymore: the harness must not
  // require an external binary (ticket 01 / `dsf boot-check`).
  withEnv("OPENCODE_BIN", undefined, () => {
    assert.throws(
      () => localProvider.resolveBinary({}),
      (err: unknown) => {
        assert.ok(err instanceof WorkerBinaryNotFound);
        assert.equal((err as { code: string }).code, "OPENCODE_BIN_NOT_FOUND");
        assert.match((err as Error).message, /OPENCODE_BIN/);
        return true;
      },
    );
  });
});

test("localProvider: spawn returns the carrier CLI shape (run --agent dsf-<role> <prompt-positional>)", () => {
  withEnv("OPENCODE_BIN", "/opt/dsf/bin/worker", () => {
    const result = localProvider.spawn({
      role: "triage",
      prompt: "# ROLE PROMPT\n\ndo triage",
    });
    assert.equal(result.command, "/opt/dsf/bin/worker");
    // Same shape the opencode provider pinned: `run --agent <role> <prompt>`.
    assert.equal(result.args[0], "run");
    assert.equal(result.args[1], "--agent");
    assert.equal(result.args[2], "dsf-triage");
    assert.equal(result.args[3], "# ROLE PROMPT\n\ndo triage");
    assert.equal(result.args.length, 4);
  });
});

test("localProvider: spawn uses @file syntax for long prompts (>200 chars) with tempFiles cleanup", () => {
  withEnv("OPENCODE_BIN", "/opt/dsf/bin/worker", () => {
    const longPrompt = "# ROLE PROMPT\n\n" + "x".repeat(300);
    const result = localProvider.spawn({
      role: "triage",
      prompt: longPrompt,
    });
    assert.equal(result.args[0], "run");
    assert.equal(result.args[1], "--agent");
    assert.equal(result.args[2], "dsf-triage");
    assert.ok(result.args[3] !== undefined && result.args[3]!.startsWith("@"), "expected @file syntax for long prompt");
    assert.ok(result.args[3] !== undefined && result.args[3]!.endsWith(".txt"), "expected .txt extension");
    assert.ok(result.tempFiles !== undefined && result.tempFiles.length === 1, "expected tempFiles array");
    assert.equal(result.tempFiles![0], result.args[3]!.slice(1));
  });
});

test("localProvider: default registry registers every role onto the LocalProvider", () => {
  // dispatch.ts imports ./providers/local.ts for the side effect; the
  // registry must already have every role bound to the local carrier so
  // spawn/replay/verbs tests keep passing without a provider override.
  for (const role of ["triage", "refine", "implement", "ci", "review", "verify", "merge"]) {
    assert.equal(resolveProvider(role).name, "local", `role ${role} not bound to localProvider`);
  }
});