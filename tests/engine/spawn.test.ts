import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

import { run, DEFAULT_IDLE_TIMEOUT_MS } from "../../lib/engine/spawn.ts";
import {
  runAgent,
  DispatchError,
  type DispatchErrorCode,
} from "../../lib/engine/dispatch.ts";

const PROJECT_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FIXTURES_DIR = join(PROJECT_ROOT, "tests", "engine", "fixtures");

const previousOpencodeBin = process.env["OPENCODE_BIN"];

function withOpencodeBin(fixture: string): { cleanup: () => void } {
  const previous = process.env["OPENCODE_BIN"];
  process.env["OPENCODE_BIN"] = join(FIXTURES_DIR, fixture);
  return {
    cleanup: () => {
      if (previous === undefined) {
        delete process.env["OPENCODE_BIN"];
      } else {
        process.env["OPENCODE_BIN"] = previous;
      }
    },
  };
}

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

// --- dispatch-level lifecycle (ticket 05 item 3) ---
//
// Each scenario points OPENCODE_BIN at a small node fixture script under
// tests/engine/fixtures/ and drives the dispatch primitive (`runAgent`) so the
// asserted `DispatchError.code` exercises the full binary -> spawn -> extract
// pipeline that the verbs surface.

async function assertDispatchCode(
  fixture: string,
  expectedCode: DispatchErrorCode,
  runInput: { idleTimeoutMs?: number } = {},
): Promise<DispatchError> {
  const ctx = withOpencodeBin(fixture);
  try {
    try {
      await runAgent({
        role: "triage",
        prompt: "fixture-driven dispatch",
        ...runInput,
      });
    } catch (err) {
      assert.ok(err instanceof DispatchError, `expected DispatchError, got ${err}`);
      assert.equal(err.code, expectedCode);
      return err as DispatchError;
    }
    assert.fail(`fixture '${fixture}' should have raised DispatchError ${expectedCode}`);
  } finally {
    ctx.cleanup();
  }
}

test("dispatch.runAgent: (a) exit 0 with a valid envelope returns the envelope", async () => {
  const ctx = withOpencodeBin("emit-valid-envelope.mjs");
  try {
    const envelope = await runAgent({
      role: "triage",
      prompt: "fixture-driven dispatch",
    });
    assert.equal(envelope.kind, "triage");
    if (envelope.kind === "triage") {
      assert.equal(envelope.agent, "dsf-triage");
      assert.equal(envelope.operation_id, "op-fixture-valid");
      assert.equal(envelope.proposed_state, "ready-to-spec");
    }
  } finally {
    ctx.cleanup();
  }
});

test("dispatch.runAgent: (b) exit 1 with no envelope is ENVELOPE_EXTRACTION_FAILED", async () => {
  await assertDispatchCode("exit-1-no-envelope.mjs", "ENVELOPE_EXTRACTION_FAILED");
});

test("dispatch.runAgent: (c) a worker that hangs is TIMEOUT", async () => {
  const err = await assertDispatchCode("hang-no-stdout.mjs", "TIMEOUT", {
    idleTimeoutMs: 400,
  });
  assert.match(err.message, /400/);
});

test("dispatch.runAgent: (d) schema-invalid JSON is ENVELOPE_VALIDATION_FAILED", async () => {
  const err = await assertDispatchCode(
    "emit-garbage-schema.mjs",
    "ENVELOPE_VALIDATION_FAILED",
  );
  assert.match(err.message, /triage_analysis|proposed_state|reason/);
});

test("dispatch.runAgent: (e) multiple <agent_result> blocks resolve to the last block", async () => {
  const ctx = withOpencodeBin("emit-multiple-blocks.mjs");
  try {
    const envelope = await runAgent({
      role: "triage",
      prompt: "fixture-driven dispatch",
    });
    assert.equal(envelope.kind, "triage");
    if (envelope.kind === "triage") {
      assert.equal(envelope.operation_id, "op-fixture-second");
      assert.equal(envelope.reason, "fixture: second (final) attempt");
    }
  } finally {
    ctx.cleanup();
  }
});

test("dispatch.runAgent: restores OPENCODE_BIN after each scenario", () => {
  assert.equal(process.env["OPENCODE_BIN"], previousOpencodeBin);
});