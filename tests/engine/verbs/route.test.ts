// The `l3sf route` verb (ticket `implementation-ground-truth/03`).
//
// The route report is what a sweep pastes into its report, so a
// sweep-to-sweep comparison names the route it ran against.

import { test } from "node:test";
import assert from "node:assert/strict";

import { handle } from "../../../lib/engine/verbs/route.ts";
import type { VerbArgs } from "../../../lib/engine/router.ts";

interface Captured {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number;
}

function makeArgs(flags: Record<string, string | boolean> = {}): {
  args: VerbArgs;
  captured: Captured;
} {
  let stdout = "";
  let stderr = "";
  const captured: Captured = {
    get stdout() {
      return stdout;
    },
    get stderr() {
      return stderr;
    },
    get code() {
      return 0;
    },
  };
  const args: VerbArgs = {
    positional: [],
    flags,
    cwd: process.cwd(),
    stdout: {
      write(chunk: string) {
        stdout += chunk;
        return true;
      },
    } as unknown as NodeJS.WritableStream,
    stderr: {
      write(chunk: string) {
        stderr += chunk;
        return true;
      },
    } as unknown as NodeJS.WritableStream,
  };
  return { args, captured };
}

const ORIGINAL_MODEL = process.env["L3SF_MODEL"];
const ORIGINAL_BASE = process.env["L3SF_OPENAI_BASE_URL"];
const ORIGINAL_KEY = process.env["L3SF_OPENAI_API_KEY"];

function setEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

test("route verb: prints the client-side route when the endpoint is unreachable", async () => {
  setEnv("L3SF_MODEL", "Ornith-1.5-35B-A3B-GGUF-Q4_K_M");
  setEnv("L3SF_OPENAI_BASE_URL", "http://127.0.0.1:1/v1");
  setEnv("L3SF_OPENAI_API_KEY", "test-key");
  const { args, captured } = makeArgs();
  const code = await handle(args);
  assert.equal(code, 0);
  assert.match(captured.stdout, /model:\s+Ornith-1\.5-35B-A3B-GGUF-Q4_K_M/);
  assert.match(captured.stdout, /serving:\s+unavailable/);
});

test("route verb: --format=json emits the route as JSON", async () => {
  setEnv("L3SF_MODEL", "Ornith-1.5-35B-A3B-GGUF-Q4_K_M");
  setEnv("L3SF_OPENAI_BASE_URL", "http://127.0.0.1:1/v1");
  setEnv("L3SF_OPENAI_API_KEY", "test-key");
  const { args, captured } = makeArgs({ format: "json" });
  const code = await handle(args);
  assert.equal(code, 0);
  const parsed = JSON.parse(captured.stdout) as {
    client: { model: string };
    serving: unknown;
  };
  assert.equal(parsed.client.model, "Ornith-1.5-35B-A3B-GGUF-Q4_K_M");
  assert.equal(parsed.serving, null);
});

test("route verb: an unconfigured endpoint is a refusal, not a crash", async () => {
  setEnv("L3SF_OPENAI_BASE_URL", undefined);
  setEnv("OPENAI_BASE_URL", undefined);
  setEnv("L3SF_OPENAI_API_KEY", undefined);
  setEnv("OPENAI_API_KEY", undefined);
  const { args, captured } = makeArgs();
  const code = await handle(args);
  assert.equal(code, 1);
  assert.match(captured.stderr, /MODEL_ROUTE_UNAVAILABLE/);
});

test.after(() => {
  setEnv("L3SF_MODEL", ORIGINAL_MODEL);
  setEnv("L3SF_OPENAI_BASE_URL", ORIGINAL_BASE);
  setEnv("L3SF_OPENAI_API_KEY", ORIGINAL_KEY);
});
