// Tests for the `.env` loader (lib/boot/dotenv.ts). The loader reads
// provider credentials from the resolved target repo's `.env` and
// applies the entries to `process.env` only when the existing value
// is empty. The tests run each case in a fresh child process via
// `node -e` so the `process.env` mutations don't leak across cases.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const PROJECT_ROOT = new URL("../..", import.meta.url).pathname;

interface RunResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

function runChild(
  body: string,
  options: { env?: Record<string, string>; cwd?: string } = {},
): RunResult {
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", body],
    {
      encoding: "utf8",
      cwd: options.cwd ?? PROJECT_ROOT,
      env: { ...process.env, ...options.env },
    },
  );
  return {
    status: result.status ?? 1,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

test("dotenv: empty .env returns loaded=false, path=null, appliedKeys=[]", () => {
  const result = runChild(
    `import { loadDotenv } from "${PROJECT_ROOT}lib/boot/dotenv.ts";
const r = loadDotenv({ toplevel: "/tmp/nonexistent-${Date.now()}" });
console.log(JSON.stringify(r));
`,
  );
  assert.equal(result.status, 0, `stderr: ${result.stderr}`);
  const parsed = JSON.parse(result.stdout.trim()) as Record<string, unknown>;
  assert.equal(parsed["loaded"], false);
  assert.equal(parsed["path"], null);
  assert.deepEqual(parsed["appliedKeys"], []);
});

test("dotenv: loads a .env with KEY=value into process.env when the key is unset", () => {
  const result = runChild(
    `import { loadDotenv } from "${PROJECT_ROOT}lib/boot/dotenv.ts";
// Confirm the key is unset before loadDotenv.
const before = process.env["L3SF_TEST_DOTENV_KEY"];
// Write a temp .env to a temp dir.
const { mkdtempSync, writeFileSync } = await import("node:fs");
const { join } = await import("node:path");
const dir = mkdtempSync("/tmp/l3sf-dotenv-");
writeFileSync(join(dir, ".env"), "L3SF_TEST_DOTENV_KEY=hello\\n");
// Load.
const r = loadDotenv({ toplevel: dir });
// Verify process.env was updated.
const after = process.env["L3SF_TEST_DOTENV_KEY"];
console.log(JSON.stringify({ before, after, applied: r.appliedKeys, loaded: r.loaded, path: r.path }));
`,
  );
  assert.equal(result.status, 0, `stderr: ${result.stderr}`);
  const parsed = JSON.parse(result.stdout.trim()) as Record<string, unknown>;
  assert.equal(parsed["before"], undefined);
  assert.equal(parsed["after"], "hello");
  assert.deepEqual(parsed["applied"], ["L3SF_TEST_DOTENV_KEY"]);
  assert.equal(parsed["loaded"], true);
  assert.ok(typeof parsed["path"] === "string" && (parsed["path"] as string).endsWith(".env"));
});

test("dotenv: already-set values are NOT overwritten", () => {
  const result = runChild(
    `import { loadDotenv } from "${PROJECT_ROOT}lib/boot/dotenv.ts";
// Set a value BEFORE loadDotenv runs.
process.env["L3SF_TEST_PRECEDENCE"] = "from-shell";
// Write a .env that would set it to a different value.
const { mkdtempSync, writeFileSync } = await import("node:fs");
const { join } = await import("node:path");
const dir = mkdtempSync("/tmp/l3sf-dotenv-");
writeFileSync(join(dir, ".env"), "L3SF_TEST_PRECEDENCE=from-file\\n");
const r = loadDotenv({ toplevel: dir });
// process.env must still hold the shell value.
const after = process.env["L3SF_TEST_PRECEDENCE"];
console.log(JSON.stringify({ after, applied: r.appliedKeys }));
`,
  );
  assert.equal(result.status, 0, `stderr: ${result.stderr}`);
  const parsed = JSON.parse(result.stdout.trim()) as Record<string, unknown>;
  assert.equal(parsed["after"], "from-shell");
  assert.deepEqual(parsed["applied"], [], "no keys should be applied when shell wins");
});

test("dotenv: comment lines and blank lines are skipped", () => {
  const result = runChild(
    `import { loadDotenv } from "${PROJECT_ROOT}lib/boot/dotenv.ts";
const { mkdtempSync, writeFileSync } = await import("node:fs");
const { join } = await import("node:path");
const dir = mkdtempSync("/tmp/l3sf-dotenv-");
writeFileSync(join(dir, ".env"), [
  "# this is a comment",
  "",
  "L3SF_TEST_FOO=bar",
  "  # indented comment",
  "",
  "L3SF_TEST_BAZ=qux",
].join("\\n"));
const r = loadDotenv({ toplevel: dir });
console.log(JSON.stringify({ foo: process.env["L3SF_TEST_FOO"], baz: process.env["L3SF_TEST_BAZ"], applied: r.appliedKeys }));
`,
  );
  assert.equal(result.status, 0, `stderr: ${result.stderr}`);
  const parsed = JSON.parse(result.stdout.trim()) as Record<string, unknown>;
  assert.equal(parsed["foo"], "bar");
  assert.equal(parsed["baz"], "qux");
  assert.deepEqual((parsed["applied"] as string[]).sort(), ["L3SF_TEST_BAZ", "L3SF_TEST_FOO"].sort());
});

test("dotenv: surrounding quotes are stripped", () => {
  const result = runChild(
    `import { loadDotenv } from "${PROJECT_ROOT}lib/boot/dotenv.ts";
const { mkdtempSync, writeFileSync } = await import("node:fs");
const { join } = await import("node:path");
const dir = mkdtempSync("/tmp/l3sf-dotenv-");
writeFileSync(join(dir, ".env"), [
  'L3SF_TEST_DOUBLE="hello world"',
  "L3SF_TEST_SINGLE='foo bar'",
  "L3SF_TEST_NONE=baz",
].join("\\n"));
const r = loadDotenv({ toplevel: dir });
console.log(JSON.stringify({
  dq: process.env["L3SF_TEST_DOUBLE"],
  sq: process.env["L3SF_TEST_SINGLE"],
  none: process.env["L3SF_TEST_NONE"],
  applied: r.appliedKeys,
}));
`,
  );
  assert.equal(result.status, 0, `stderr: ${result.stderr}`);
  const parsed = JSON.parse(result.stdout.trim()) as Record<string, unknown>;
  assert.equal(parsed["dq"], "hello world");
  assert.equal(parsed["sq"], "foo bar");
  assert.equal(parsed["none"], "baz");
});

test("dotenv: malformed lines (no `=`) are skipped without error", () => {
  const result = runChild(
    `import { loadDotenv } from "${PROJECT_ROOT}lib/boot/dotenv.ts";
const { mkdtempSync, writeFileSync } = await import("node:fs");
const { join } = await import("node:path");
const dir = mkdtempSync("/tmp/l3sf-dotenv-");
writeFileSync(join(dir, ".env"), [
  "this-is-not-a-valid-line",
  "=missing-key",
  "L3SF_TEST_OK=value",
].join("\\n"));
const r = loadDotenv({ toplevel: dir });
console.log(JSON.stringify({ ok: process.env["L3SF_TEST_OK"], applied: r.appliedKeys }));
`,
  );
  assert.equal(result.status, 0, `stderr: ${result.stderr}`);
  const parsed = JSON.parse(result.stdout.trim()) as Record<string, unknown>;
  assert.equal(parsed["ok"], "value");
  assert.deepEqual(parsed["applied"], ["L3SF_TEST_OK"]);
});
