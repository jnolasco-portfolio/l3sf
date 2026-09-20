import { test } from "node:test";
import assert from "node:assert/strict";

import { opencodeProvider, OpencodeBinaryNotFound } from "../../../lib/engine/providers/opencode.ts";

test("opencodeProvider: resolveBinary honours OPENCODE_BIN env override", () => {
  const original = process.env["OPENCODE_BIN"];
  process.env["OPENCODE_BIN"] = "/opt/opencode/bin/opencode";
  try {
    const resolved = opencodeProvider.resolveBinary({});
    assert.equal(resolved, "/opt/opencode/bin/opencode");
  } finally {
    if (original === undefined) delete process.env["OPENCODE_BIN"];
    else process.env["OPENCODE_BIN"] = original;
  }
});

test("opencodeProvider: resolveBinary ignores empty OPENCODE_BIN and falls through", () => {
  const original = process.env["OPENCODE_BIN"];
  process.env["OPENCODE_BIN"] = "";
  try {
    // The function must not return an empty string — fall through to the
    // next resolution stage. We don't assert on which stage wins because the
    // test environment may or may not have an opencode binary on PATH; we
    // only assert the result is a non-empty string.
    const resolved = opencodeProvider.resolveBinary({});
    assert.ok(resolved.length > 0, "expected a non-empty binary path");
  } finally {
    if (original === undefined) delete process.env["OPENCODE_BIN"];
    else process.env["OPENCODE_BIN"] = original;
  }
});

test("opencodeProvider: resolveBinary throws OpencodeBinaryNotFound when nothing resolves", () => {
  // Force every stage to fail by pointing env at an obviously bogus value,
  // masking PATH so `which opencode` cannot find anything, and running from
  // a directory that has no package.json declaring dsf.opencodeBin.
  const originalEnv = process.env["OPENCODE_BIN"];
  const originalPath = process.env["PATH"];
  process.env["OPENCODE_BIN"] = "";
  process.env["PATH"] = "/nonexistent";
  try {
    // Resolve from a tempdir so package.json resolution does not find the
    // repo's own package.json.
    const originalCwd = process.cwd();
    const tmp = process.env["TMPDIR"] ?? "/tmp";
    process.chdir(tmp);
    try {
      assert.throws(
        () => opencodeProvider.resolveBinary({}),
        (err: unknown) => {
          assert.ok(err instanceof OpencodeBinaryNotFound);
          assert.equal((err as { code: string }).code, "OPENCODE_BIN_NOT_FOUND");
          return true;
        },
      );
    } finally {
      process.chdir(originalCwd);
    }
  } finally {
    if (originalEnv === undefined) delete process.env["OPENCODE_BIN"];
    else process.env["OPENCODE_BIN"] = originalEnv;
    if (originalPath === undefined) delete process.env["PATH"];
    else process.env["PATH"] = originalPath;
  }
});

test("opencodeProvider: resolveBinary prefers OPENCODE_BIN over the PATH lookup", () => {
  // When OPENCODE_BIN is set, the function must return it even when a real
  // opencode binary is on PATH. We assert deterministically by setting both.
  const originalEnv = process.env["OPENCODE_BIN"];
  process.env["OPENCODE_BIN"] = "/usr/local/bin/my-opencode";
  try {
    const resolved = opencodeProvider.resolveBinary({});
    assert.equal(resolved, "/usr/local/bin/my-opencode");
  } finally {
    if (originalEnv === undefined) delete process.env["OPENCODE_BIN"];
    else process.env["OPENCODE_BIN"] = originalEnv;
  }
});

test("opencodeProvider: spawn returns the opencode CLI shape (run --agent dsf-<role> <prompt-positional>)", () => {
  const result = opencodeProvider.spawn({
    role: "triage",
    prompt: "# ROLE PROMPT\n\ndo triage",
  });
  assert.equal(typeof result.command, "string");
  assert.ok(result.command.length > 0, "expected a non-empty command");
  // The shape the dispatch primitive expects, in order. The prompt is the
  // positional `message..` argument (`opencode run --agent <role> <message>`),
  // NOT `--prompt <value>`: opencode 1.18.31 (and later) does not accept
  // `--prompt` as a flag.
  assert.equal(result.args[0], "run");
  assert.equal(result.args[1], "--agent");
  assert.equal(result.args[2], "dsf-triage");
  assert.equal(result.args[3], "# ROLE PROMPT\n\ndo triage");
  assert.equal(result.args.length, 4);
});

test("opencodeProvider: spawn uses @file syntax for long prompts", () => {
  const longPrompt = "# ROLE PROMPT\n\n" + "x".repeat(300);
  const result = opencodeProvider.spawn({
    role: "triage",
    prompt: longPrompt,
  });
  assert.equal(result.args[0], "run");
  assert.equal(result.args[1], "--agent");
  assert.equal(result.args[2], "dsf-triage");
  // Long prompts are passed via @file syntax
  assert.ok(result.args[3] !== undefined && result.args[3]!.startsWith("@"), "expected @file syntax for long prompt");
  assert.ok(result.args[3] !== undefined && result.args[3]!.endsWith(".txt"), "expected .txt extension");
  assert.ok(result.tempFiles !== undefined && result.tempFiles.length === 1, "expected tempFiles array");
  assert.equal(result.tempFiles![0], result.args[3]!.slice(1));
});

test("opencodeProvider: long prompt via @file produces envelope", async () => {
  // This test exercises the full runAgent path with a long prompt that triggers
  // the @file syntax. It verifies that the envelope is extracted correctly.
  // Skip if opencode is not available or the target repo is not set up.
  const hasOpencode = process.env.OPENCODE_BIN !== undefined || await import("node:child_process").then(({ execSync }) => {
    try { execSync("which opencode", { stdio: "ignore" }); return true; } catch { return false; }
  });
  if (!hasOpencode) {
    console.log("SKIP: opencode not available");
    return;
  }
  const targetRepo = "/tmp/capstone-todo";
  const { existsSync } = await import("node:fs");
  if (!existsSync(targetRepo)) {
    console.log(`SKIP: target repo ${targetRepo} not found`);
    return;
  }
  const { run: spawnRun } = await import("../../../lib/engine/spawn.ts");
  const { extractEnvelope } = await import("../../../lib/engine/envelope.ts");
  const { readFileSync } = await import("node:fs");
  
  // Use the real role prompt so the LLM knows how to behave
  const rolePrompt = readFileSync("/home/jnolasco/code/jnolasco/dark-factory/agents/dsf-triage.md", "utf8");
  const longPrompt = rolePrompt + "\n\n" + "x".repeat(300) + "\n\n" + "When done, emit your final agent_result envelope as JSON inside <agent_result>...</agent_result> tags and exit.\n\n# Test ticket";
  
  const providerSpawn = opencodeProvider.spawn({ role: "triage", prompt: longPrompt });
  
  assert.ok(providerSpawn.args[3] !== undefined && providerSpawn.args[3]!.startsWith("@"), "provider should use @file syntax");
  assert.ok(providerSpawn.tempFiles !== undefined && providerSpawn.tempFiles.length === 1);
  
  const finalArgs = [...providerSpawn.args, "--auto"];
  const env: Readonly<Record<string, string>> = {
    OPENCODE_CONFIG_DIR: "/home/jnolasco/code/jnolasco/dark-factory/.opencode",
    ...(process.env.OPENROUTER_API_KEY !== undefined ? { OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY } : {}),
  };
  
  const result = await spawnRun({
    command: providerSpawn.command,
    args: finalArgs,
    env,
    cwd: "/tmp/capstone-todo",
    idleTimeoutMs: 300000,
  });
  
  // Clean up temp file
  if (providerSpawn.tempFiles) {
    const { unlinkSync } = await import("node:fs");
    for (const fp of providerSpawn.tempFiles) {
      try { unlinkSync(fp); } catch { /* already gone */ }
    }
  }
  
  assert.equal(result.exitCode, 0, `opencode exited with code ${result.exitCode}; stderr: ${result.stderr.slice(0, 200)}`);
  
  const extract = extractEnvelope(result.stdout);
  assert.ok("envelope" in extract, `expected envelope in extraction result, got: ${JSON.stringify(extract).slice(0, 500)}`);
});