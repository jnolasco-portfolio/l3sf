import { test } from "node:test";
import assert from "node:assert/strict";

import { DispatchError, runAgent } from "../../lib/engine/dispatch.ts";
import { ENVELOPE_INSTRUCTION } from "../../lib/engine/envelope.ts";
import type {
  ProviderDispatch,
  SpawnResultLike,
} from "../../lib/engine/dispatch.ts";
import type { SpawnOptions } from "../../lib/engine/spawn.ts";

const TRIAGE_ENVELOPE_JSON = JSON.stringify({
  operation_id: "op-001",
  ticket_id: ".scratch/dsf-v0/issues/01-triage.md",
  agent: "dsf-triage",
  status: "succeeded",
  proposed_state: "ready-to-spec",
  current_state_observed: "needs-triage",
  reason: "valid request",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2025-01-01T00:00:00Z",
  kind: "triage",
  triage_analysis: {
    classification: {
      work_type: "feature",
      urgency: "medium",
      impact: "medium",
      dependencies: [],
      risks: [],
    },
    duplicate_analysis: {
      is_duplicate: false,
      candidate_ticket_ids: [],
      similarity_reason: "no similar tickets",
      recommended_action: "continue_investigation",
    },
  },
});

function makeStubProvider(overrides: Partial<ProviderDispatch> = {}): ProviderDispatch {
  return {
    name: "stub",
    spawn: () => ({ command: "/bin/true", args: [] }),
    ...overrides,
  };
}

function makeFakeSpawner(
  result: Partial<SpawnResultLike>,
): (options: SpawnOptions) => Promise<SpawnResultLike> {
  return async () => ({
    stdout: "",
    stderr: "",
    exitCode: 0,
    durationMs: 0,
    killedByTimeout: false,
    ...result,
  });
}

// --- Prompt rendering ---

test("dispatch.runAgent: renders prompt as override + envelope instruction + context", async () => {
  let capturedPrompt: string | undefined;
  const provider = makeStubProvider({
    spawn: ({ prompt }) => {
      capturedPrompt = prompt;
      return { command: "/bin/true", args: [] };
    },
  });
  await runAgent({
    role: "implement",
    prompt: "# ROLE PROMPT\n\ndo triage",
    promptArgs: "ticket body: hello",
    provider,
    spawner: makeFakeSpawner({ stdout: `<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>` }),
  });
  assert.ok(capturedPrompt !== undefined, "provider.spawn was not called");
  assert.match(capturedPrompt ?? "", /# ROLE PROMPT/);
  assert.match(capturedPrompt ?? "", /do triage/);
  assert.match(capturedPrompt ?? "", new RegExp(ENVELOPE_INSTRUCTION));
  assert.match(capturedPrompt ?? "", /ticket body: hello/);
  // Strict shape: role prompt + blank line + instruction + blank line + context.
  assert.match(
    capturedPrompt ?? "",
    new RegExp(`do triage\\n\\n${ENVELOPE_INSTRUCTION}\\n\\nticket body: hello`),
  );
});

test("dispatch.runAgent: omits the trailing context when promptArgs is empty", async () => {
  let capturedPrompt: string | undefined;
  const provider = makeStubProvider({
    spawn: ({ prompt }) => {
      capturedPrompt = prompt;
      return { command: "/bin/true", args: [] };
    },
  });
  await runAgent({
    role: "implement",
    prompt: "# ROLE PROMPT",
    promptArgs: "",
    provider,
    spawner: makeFakeSpawner({ stdout: `<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>` }),
  });
  assert.ok(capturedPrompt !== undefined);
  assert.ok(!(capturedPrompt ?? "").includes("ticket body"));
  // The instruction is the very last line when there is no context.
  assert.ok((capturedPrompt ?? "").endsWith(ENVELOPE_INSTRUCTION));
});

test("dispatch.runAgent: reads agents/dsf-<role>.md when no prompt override is provided", async () => {
  // The repo ships `agents/dsf-implement.md` so this assertion verifies the
  // dispatch primitive's file lookup landed on it. Without an override, the
  // rendered prompt must contain a recognizable chunk of that file.
  let capturedPrompt: string | undefined;
  const provider = makeStubProvider({
    spawn: ({ prompt }) => {
      capturedPrompt = prompt;
      return { command: "/bin/true", args: [] };
    },
  });
  await runAgent({
    role: "implement",
    provider,
    spawner: makeFakeSpawner({ stdout: `<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>` }),
  });
  assert.ok(capturedPrompt !== undefined);
  assert.match(capturedPrompt ?? "", /Implement Sub-agent/);
  assert.match(capturedPrompt ?? "", new RegExp(ENVELOPE_INSTRUCTION));
});

test("dispatch.runAgent: SPAWN_FAILED when the role prompt file is missing and no override is given", async () => {
  const provider = makeStubProvider();
  await assert.rejects(
    runAgent({
      role: "nonexistent-role",
      provider,
      spawner: makeFakeSpawner({}),
    }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal((err as DispatchError).code, "SPAWN_FAILED");
      assert.match((err as DispatchError).message, /role prompt file not found/);
      return true;
    },
  );
});

// --- Provider resolution ---

test("dispatch.runAgent: passes role + prompt through to provider.spawn", async () => {
  let capturedRole: string | undefined;
  let capturedPrompt: string | undefined;
  const provider = makeStubProvider({
    spawn: ({ role, prompt }) => {
      capturedRole = role;
      capturedPrompt = prompt;
      return { command: "/bin/true", args: [] };
    },
  });
  await runAgent({
    role: "implement",
    prompt: "# IMPL PROMPT",
    provider,
    spawner: makeFakeSpawner({ stdout: `<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>` }),
  });
  assert.equal(capturedRole, "implement");
  assert.match(capturedPrompt ?? "", /# IMPL PROMPT/);
});

test("dispatch.runAgent: hands provider args straight through to the spawner", async () => {
  let capturedCommand: string | undefined;
  let capturedArgs: readonly string[] | undefined;
  const provider: ProviderDispatch = {
    name: "stub",
    spawn: () => ({
      command: process.execPath,
      args: ["-e", `process.stdout.write('<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>'); process.exit(0);`],
    }),
  };
  const spawner = async (opts: SpawnOptions): Promise<SpawnResultLike> => {
    capturedCommand = opts.command;
    capturedArgs = opts.args;
    return makeFakeSpawner({
      stdout: `<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>`,
    })({ command: "", args: [] });
  };
  await runAgent({ role: "implement", prompt: "stub", provider, spawner });
  assert.equal(capturedCommand, process.execPath);
  // Just check the first arg — the script is the full envelope-stringified
  // JSON and a content-equality check would be noisy.
  assert.equal(capturedArgs?.[0], "-e");
});

test("dispatch.runAgent: forwards idleTimeoutMs override to the spawner", async () => {
  let capturedIdleTimeoutMs: number | undefined;
  const provider = makeStubProvider();
  const spawner = async (opts: SpawnOptions): Promise<SpawnResultLike> => {
    capturedIdleTimeoutMs = opts.idleTimeoutMs;
    return makeFakeSpawner({
      stdout: `<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>`,
    })({ command: "", args: [] });
  };
  await runAgent({
    role: "implement",
    prompt: "stub",
    provider,
    spawner,
    idleTimeoutMs: 1_800_000,
  });
  assert.equal(capturedIdleTimeoutMs, 1_800_000);
});

// --- Successful dispatch ---

test("dispatch.runAgent: returns the typed envelope on success", async () => {
  const provider = makeStubProvider();
  const envelope = await runAgent({
    role: "implement",
    prompt: "# ROLE",
    provider,
    spawner: makeFakeSpawner({ stdout: `<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>` }),
  });
  assert.equal(envelope.kind, "triage");
  assert.equal(envelope.operation_id, "op-001");
  assert.equal(envelope.proposed_state, "ready-to-spec");
});

// --- Error paths ---

test("dispatch.runAgent: OPENCODE_BIN_NOT_FOUND when provider.spawn throws a binary-missing error", async () => {
  // Mirrors the LocalProvider's `WorkerBinaryNotFound` shape (which keeps the
  // legacy `OPENCODE_BIN_NOT_FOUND` code): the provider tags its own
  // binary-resolution failures with `code: "OPENCODE_BIN_NOT_FOUND"` so the
  // dispatch primitive can classify them without blanket-catching arbitrary
  // provider errors.
  class BinaryMissing extends Error {
    readonly code = "OPENCODE_BIN_NOT_FOUND";
    constructor(reason: string) {
      super(reason);
      this.name = "BinaryMissing";
    }
  }
  const provider = makeStubProvider({
    spawn: () => {
      throw new BinaryMissing("binary missing");
    },
  });
  await assert.rejects(
    runAgent({
      role: "implement",
      prompt: "# ROLE",
      provider,
      spawner: makeFakeSpawner({}),
    }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal((err as DispatchError).code, "OPENCODE_BIN_NOT_FOUND");
      assert.match((err as DispatchError).message, /binary missing/);
      return true;
    },
  );
});

test("dispatch.runAgent: SPAWN_FAILED when provider.spawn throws an unrelated error", async () => {
  // A non-binary provider error (e.g. a missing API key) must surface as
  // SPAWN_FAILED, not as OPENCODE_BIN_NOT_FOUND.
  class MissingApiKey extends Error {
    readonly code = "MISSING_API_KEY";
    constructor(reason: string) {
      super(reason);
      this.name = "MissingApiKey";
    }
  }
  const provider = makeStubProvider({
    spawn: () => {
      throw new MissingApiKey("set DSF_CODEX_KEY to dispatch codex");
    },
  });
  await assert.rejects(
    runAgent({
      role: "implement",
      prompt: "# ROLE",
      provider,
      spawner: makeFakeSpawner({}),
    }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal((err as DispatchError).code, "SPAWN_FAILED");
      assert.match((err as DispatchError).message, /DSF_CODEX_KEY/);
      return true;
    },
  );
});

test("dispatch.runAgent: SPAWN_FAILED when no provider is registered for the role", async () => {
  // The dispatch primitive wraps a missing-provider registry lookup in a
  // typed DispatchError so verb handlers always see the same shape.
  await assert.rejects(
    runAgent({
      role: "nonexistent-role",
      prompt: "# ROLE",
      spawner: makeFakeSpawner({}),
    }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal((err as DispatchError).code, "SPAWN_FAILED");
      assert.match((err as DispatchError).message, /no AgentProvider registered/);
      return true;
    },
  );
});

test("dispatch.runAgent: SPAWN_FAILED when exitCode=null and not killedByTimeout", async () => {
  const provider = makeStubProvider();
  await assert.rejects(
    runAgent({
      role: "implement",
      prompt: "# ROLE",
      provider,
      spawner: makeFakeSpawner({
        exitCode: null,
        killedByTimeout: false,
        stderr: "spawn ENOENT",
      }),
    }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal((err as DispatchError).code, "SPAWN_FAILED");
      assert.match((err as DispatchError).message, /spawn ENOENT/);
      return true;
    },
  );
});

test("dispatch.runAgent: TIMEOUT when the spawner reports killedByTimeout", async () => {
  const provider = makeStubProvider();
  await assert.rejects(
    runAgent({
      role: "implement",
      prompt: "# ROLE",
      provider,
      idleTimeoutMs: 100,
      spawner: makeFakeSpawner({ killedByTimeout: true, exitCode: 137 }),
    }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal((err as DispatchError).code, "TIMEOUT");
      assert.match((err as DispatchError).message, /killed/);
      return true;
    },
  );
});

test("dispatch.runAgent: ENVELOPE_EXTRACTION_FAILED when stdout has no <agent_result> tags", async () => {
  const provider = makeStubProvider();
  await assert.rejects(
    runAgent({
      role: "implement",
      prompt: "# ROLE",
      provider,
      retryDelayMs: 0,
      spawner: makeFakeSpawner({
        stdout: "the worker wrote prose but forgot the envelope",
      }),
    }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal((err as DispatchError).code, "ENVELOPE_EXTRACTION_FAILED");
      assert.ok((err as DispatchError).cause !== undefined);
      const cause = (err as DispatchError).cause as { code: string };
      assert.equal(cause.code, "ENVELOPE_NOT_FOUND");
      return true;
    },
  );
});

test("dispatch.runAgent: RATE_LIMITED (with stderr tail) when stderr carries a rate-limit banner", async () => {
  const provider = makeStubProvider();
  await assert.rejects(
    runAgent({
      role: "implement",
      prompt: "# ROLE",
      provider,
      retryDelayMs: 0,
      spawner: makeFakeSpawner({
        stdout: "",
        stderr: "Error: All models exhausted: 6 rate-limited or on cooldown",
      }),
    }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal((err as DispatchError).code, "RATE_LIMITED");
      assert.match(
        (err as DispatchError).message,
        /All models exhausted: 6 rate-limited or on cooldown/,
      );
      return true;
    },
  );
});

test("dispatch.runAgent: ENVELOPE_EXTRACTION_FAILED keeps a worker-stderr tail when stderr is ordinary", async () => {
  const provider = makeStubProvider();
  await assert.rejects(
    runAgent({
      role: "implement",
      prompt: "# ROLE",
      provider,
      retryDelayMs: 0,
      spawner: makeFakeSpawner({
        stdout: "",
        stderr: "warning: the worker printed an unrelated banner",
      }),
    }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal((err as DispatchError).code, "ENVELOPE_EXTRACTION_FAILED");
      assert.match(
        (err as DispatchError).message,
        /warning: the worker printed an unrelated banner/,
      );
      return true;
    },
  );
});

test("dispatch.runAgent: ENVELOPE_EXTRACTION_FAILED includes a worker-stdout tail when stdout has no envelope", async () => {
  const provider = makeStubProvider();
  await assert.rejects(
    runAgent({
      role: "implement",
      prompt: "# ROLE",
      provider,
      retryDelayMs: 0,
      spawner: makeFakeSpawner({
        stdout: "worker prose with no envelope at all",
        stderr: "",
      }),
    }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal((err as DispatchError).code, "ENVELOPE_EXTRACTION_FAILED");
      assert.match(
        (err as DispatchError).message,
        /; stdout: worker prose with no envelope at all/,
      );
      return true;
    },
  );
});

test("dispatch.runAgent: archives raw worker stdout on extraction failure", async () => {
  const provider = makeStubProvider();
  const stdout = "<agent_result>{ not json }</agent_result>\ntrailing prose";
  const { mkdirSync } = await import("node:fs");
  const archivedDir = "/tmp/scratch/todo-app/.dsf-debug";
  mkdirSync(archivedDir, { recursive: true });
  await assert.rejects(
    runAgent({
      role: "implement",
      prompt: "# ROLE",
      promptArgs:
        "ticket_path: /tmp/scratch/todo-app/issues/05-fixture.md\ncontext: x",
      provider,
      spawner: makeFakeSpawner({ stdout, stderr: "" }),
    }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal(
        (err as DispatchError).code,
        "ENVELOPE_EXTRACTION_FAILED",
      );
      assert.match(
        (err as DispatchError).message,
        /; stdout: .*{ not json }.*/,
      );
      return true;
    },
  );
  // Give the async archive one microtask to complete.
  await new Promise((r) => setTimeout(r, 0));
  const { readFileSync } = await import("node:fs");
  const entries = await import("node:fs/promises").then(async (fs) => {
    if (!(await fs.stat(archivedDir)).isDirectory()) return [] as string[];
    return fs.readdir(archivedDir);
  });
  assert.ok(entries.length >= 1, "expected at least one archived stdout blob");
  const blob = readFileSync(`${archivedDir}/${entries[entries.length - 1]!}`, "utf8");
  assert.equal(blob, stdout);
});

test("dispatch.runAgent: ENVELOPE_EXTRACTION_FAILED when the inner JSON is malformed", async () => {
  const provider = makeStubProvider();
  await assert.rejects(
    runAgent({
      role: "implement",
      prompt: "# ROLE",
      provider,
      spawner: makeFakeSpawner({
        stdout: "<agent_result>{ not json }</agent_result>",
      }),
    }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal((err as DispatchError).code, "ENVELOPE_EXTRACTION_FAILED");
      const cause = (err as DispatchError).cause as { code: string };
      assert.equal(cause.code, "ENVELOPE_MALFORMED_JSON");
      return true;
    },
  );
});

test("dispatch.runAgent: ENVELOPE_VALIDATION_FAILED when the JSON has an invalid status enum", async () => {
  const provider = makeStubProvider();
  await assert.rejects(
    runAgent({
      role: "implement",
      prompt: "# ROLE",
      provider,
      spawner: makeFakeSpawner({
        stdout: `<agent_result>${JSON.stringify({ kind: "triage", status: "unknown" })}</agent_result>`,
      }),
    }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal((err as DispatchError).code, "ENVELOPE_VALIDATION_FAILED");
      return true;
    },
  );
});

// --- Retry policy (ADR-0010) ---
//
// The no-envelope extraction class (cause.code === "ENVELOPE_NOT_FOUND") is a
// transient model flake and is retried with backoff; present-but-broken
// emissions (ENVELOPE_MALFORMED_JSON / ENVELOPE_VALIDATION_FAILED) are
// permanent and fail with a single spawn so systematic bugs are not masked.

test("dispatch.runAgent: retries a no-envelope emission and succeeds on the next attempt", async () => {
  const provider = makeStubProvider();
  let spawnCount = 0;
  const spawner = async (_opts: SpawnOptions): Promise<SpawnResultLike> => {
    spawnCount += 1;
    if (spawnCount === 1) {
      // The exact class from E2E intake 02: a stray closing tag with no
      // envelope content anywhere in the output.
      return makeFakeSpawner({
        stdout: "</agent_result></arg_value>\n</tool_call>",
        stderr: "agent_result envelope",
      })(_opts);
    }
    return makeFakeSpawner({
      stdout: `<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>`,
    })(_opts);
  };
  const envelope = await runAgent({
    role: "implement",
    prompt: "# ROLE",
    provider,
    spawner,
    retryDelayMs: 0,
  });
  assert.equal(spawnCount, 2, "expected one retry after the no-envelope emission");
  assert.equal(envelope.kind, "triage");
  assert.equal(envelope.operation_id, "op-001");
});

test("dispatch.runAgent: retries a solo-prose no-envelope emission", async () => {
  const provider = makeStubProvider();
  let spawnCount = 0;
  const spawner = async (_opts: SpawnOptions): Promise<SpawnResultLike> => {
    spawnCount += 1;
    if (spawnCount === 1) {
      return makeFakeSpawner({ stdout: "the worker wrote prose but forgot the envelope" })(_opts);
    }
    return makeFakeSpawner({
      stdout: `<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>`,
    })(_opts);
  };
  const envelope = await runAgent({ role: "implement", prompt: "# ROLE", provider, spawner, retryDelayMs: 0 });
  assert.equal(spawnCount, 2, "expected one retry after the prose-only emission");
  assert.equal(envelope.kind, "triage");
});

test("dispatch.runAgent: does NOT retry a malformed-but-present envelope (single spawn)", async () => {
  const provider = makeStubProvider();
  let spawnCount = 0;
  const spawner = async (_opts: SpawnOptions): Promise<SpawnResultLike> => {
    spawnCount += 1;
    return makeFakeSpawner({ stdout: "<agent_result>{ not json }</agent_result>" })(_opts);
  };
  await assert.rejects(
    runAgent({ role: "implement", prompt: "# ROLE", provider, spawner }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal((err as DispatchError).code, "ENVELOPE_EXTRACTION_FAILED");
      const cause = (err as DispatchError).cause as { code: string };
      assert.equal(cause.code, "ENVELOPE_MALFORMED_JSON");
      return true;
    },
  );
  assert.equal(spawnCount, 1, "malformed-but-present envelopes must not be retried");
});

test("dispatch.runAgent: does NOT retry a validation failure (single spawn)", async () => {
  const provider = makeStubProvider();
  let spawnCount = 0;
  const spawner = async (_opts: SpawnOptions): Promise<SpawnResultLike> => {
    spawnCount += 1;
    return makeFakeSpawner({
      stdout: `<agent_result>${JSON.stringify({ kind: "triage", status: "unknown" })}</agent_result>`,
    })(_opts);
  };
  await assert.rejects(
    runAgent({ role: "implement", prompt: "# ROLE", provider, spawner }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal((err as DispatchError).code, "ENVELOPE_VALIDATION_FAILED");
      return true;
    },
  );
  assert.equal(spawnCount, 1, "validation-failing envelopes must not be retried");
});

test("dispatch.runAgent: passes exitCode=0 success through to the envelope", async () => {
  const provider = makeStubProvider();
  // Use a real subprocess that emits the envelope and exits 0.
  const envelope = await runAgent({
    role: "implement",
    prompt: "# ROLE",
    provider,
    spawner: async (_opts: SpawnOptions): Promise<SpawnResultLike> => {
      const { spawn } = await import("node:child_process");
      return await new Promise<SpawnResultLike>((resolve) => {
        const start = Date.now();
        const child = spawn(
          process.execPath,
          [
            "-e",
            `process.stdout.write('<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>'); process.exit(0);`,
          ],
          { stdio: ["ignore", "pipe", "pipe"] },
        );
        let stdout = "";
        let stderr = "";
        child.stdout?.on("data", (d: Buffer) => {
          stdout += d.toString("utf8");
        });
        child.stderr?.on("data", (d: Buffer) => {
          stderr += d.toString("utf8");
        });
        child.on("close", (code) => {
          resolve({
            stdout,
            stderr,
            exitCode: code,
            durationMs: Date.now() - start,
            killedByTimeout: false,
          });
        });
      });
    },
  });
  assert.equal(envelope.kind, "triage");
});

test("dispatch.runAgent: works through the default LocalProvider when OPENCODE_BIN is set", async () => {
  // E2E sanity: the default registry (dispatch.ts imports
  // `./providers/local.ts`, which registers every role onto the
  // LocalProvider) wires the worker carrier. We set OPENCODE_BIN to node
  // (the legacy test-seam env name LocalProvider still reads), resolve the
  // provider through the registry, and confirm runAgent resolves the binary
  // through the real provider path. We stub the spawner so we don't actually
  // shell out to node with the LocalProvider-shaped argv (which would just
  // print "run: not found" and exit non-zero).
  const original = process.env["OPENCODE_BIN"];
  process.env["OPENCODE_BIN"] = process.execPath;
  try {
    const { resolveProvider } = await import(
      "../../lib/engine/providers/types.ts"
    );
    const { localProvider } = await import(
      "../../lib/engine/providers/local.ts"
    );
    // Sanity-check the registry has the LocalProvider for "triage".
    const provider = resolveProvider("triage");
    assert.equal(provider.name, localProvider.name);
    const envelope = await runAgent({
      role: "implement",
      prompt: "# ROLE",
      promptArgs: "ticket body",
      // Provider override isn't even needed — but we still keep it for
      // determinism in case the default registry changes later.
      provider,
      spawner: makeFakeSpawner({
        stdout: `<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>`,
      }),
    });
    assert.equal(envelope.kind, "triage");
  } finally {
    if (original === undefined) delete process.env["OPENCODE_BIN"];
    else process.env["OPENCODE_BIN"] = original;
  }
});