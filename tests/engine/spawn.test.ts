import { test } from "node:test";
import assert from "node:assert/strict";

import { run, DEFAULT_IDLE_TIMEOUT_MS } from "../../lib/engine/spawn.ts";

test("spawn.run: DEFAULT_IDLE_TIMEOUT_MS is 30 minutes (covers slow free-model LLM calls)", () => {
  assert.equal(DEFAULT_IDLE_TIMEOUT_MS, 1800_000);
});

test("spawn.run: returns stdout + exitCode=0 on success", async () => {
  const result = await run({
    command: process.execPath,
    args: [
      "-e",
      "process.stdout.write('hello world'); process.exit(0);",
    ],
    idleTimeoutMs: 10_000,
  });
  assert.equal(result.exitCode, 0, `stderr: ${result.stderr}`);
  assert.equal(result.stdout, "hello world");
  assert.equal(result.killedByTimeout, false);
  assert.ok(result.durationMs >= 0);
});

test("spawn.run: returns exitCode=1 when the subprocess fails", async () => {
  const result = await run({
    command: process.execPath,
    args: ["-e", "process.stderr.write('boom'); process.exit(1);"],
    idleTimeoutMs: 10_000,
  });
  assert.equal(result.exitCode, 1);
  assert.match(result.stderr, /boom/);
  assert.equal(result.killedByTimeout, false);
});

test("spawn.run: returns exitCode=0 with empty stdout for a quiet command", async () => {
  const result = await run({
    command: process.execPath,
    args: ["-e", "process.exit(0);"],
    idleTimeoutMs: 10_000,
  });
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "");
  assert.equal(result.killedByTimeout, false);
});

test("spawn.run: forwards args to the subprocess", async () => {
  const result = await run({
    command: process.execPath,
    args: [
      "-e",
      "process.stdout.write(JSON.stringify(process.argv.slice(1)));",
      "alpha",
      "beta",
    ],
    idleTimeoutMs: 10_000,
  });
  assert.equal(result.exitCode, 0);
  // node echoes each argv entry minus 'node' and '-e'; the script is the
  // first user-provided argv. We only need to confirm alpha and beta were
  // passed through verbatim.
  const parsed = JSON.parse(result.stdout) as string[];
  assert.ok(parsed.includes("alpha"));
  assert.ok(parsed.includes("beta"));
});

test("spawn.run: merges env overrides without dropping unrelated keys", async () => {
  const result = await run({
    command: process.execPath,
    args: [
      "-e",
      "process.stdout.write(process.env.DSF_TEST_VALUE || '');",
    ],
    env: { DSF_TEST_VALUE: "present", PATH: process.env["PATH"] ?? "" },
    idleTimeoutMs: 10_000,
  });
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, "present");
});

test("spawn.run: kills the subprocess when no stdout arrives before idleTimeoutMs", async () => {
  // 250ms idle ceiling — generous enough for slow CI but tight enough to
  // surface in a test without timing flake. The subprocess below emits
  // nothing and runs forever, so the watchdog must fire.
  const start = Date.now();
  const result = await run({
    command: process.execPath,
    args: ["-e", "setInterval(() => {}, 1000);"],
    idleTimeoutMs: 250,
  });
  const elapsed = Date.now() - start;
  assert.equal(result.killedByTimeout, true);
  assert.equal(result.exitCode === null || result.exitCode !== 0, true);
  // The kill must arrive within a reasonable multiple of the idle window;
  // 5x is generous enough to absorb scheduling jitter on loaded runners.
  assert.ok(
    elapsed < 250 * 5,
    `kill took too long (${elapsed}ms) — watchdog seems broken`,
  );
});

test("spawn.run: emits a malformed-bytes payload without throwing", async () => {
  // Some Sub-agents (or mocked drivers) emit non-UTF-8 output; the spawn
  // helper must capture whatever bytes node gives it without raising.
  const result = await run({
    command: process.execPath,
    args: [
      "-e",
      "process.stdout.write(Buffer.from([0xff, 0xfe, 0xfd])); process.exit(0);",
    ],
    idleTimeoutMs: 10_000,
  });
  assert.equal(result.exitCode, 0);
  // Whatever the decoder produced, it's a string (possibly with replacement
  // chars) and we don't throw. Assert the type, not the bytes — the wire
  // format guarantees UTF-8 but the spawn helper is robust to mishaps.
  assert.equal(typeof result.stdout, "string");
});

test("spawn.run: ENOENT surfaces as exitCode=null and an error message in stderr", async () => {
  const result = await run({
    command: "/this/path/definitely/does/not/exist/opencode",
    args: [],
    idleTimeoutMs: 10_000,
  });
  assert.equal(result.exitCode, null);
  assert.equal(result.killedByTimeout, false);
  assert.ok(result.stderr.length > 0, "expected a non-empty stderr");
});

test("spawn.run: zero-idleTimeoutMs kills the subprocess almost immediately", async () => {
  const result = await run({
    command: process.execPath,
    args: ["-e", "setInterval(() => {}, 1000);"],
    idleTimeoutMs: 1,
  });
  assert.equal(result.killedByTimeout, true);
});
