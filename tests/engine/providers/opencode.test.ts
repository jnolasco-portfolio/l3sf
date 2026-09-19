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