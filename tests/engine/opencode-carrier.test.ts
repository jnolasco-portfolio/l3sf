// The opencode carrier (ADR-0030, ticket `corridor-2026-10-22/25`).
//
// The carrier writes a per-dispatch config outside the workspace, spawns
// `opencode run --agent l3sf-<role>` against it, and reads the envelope the MCP
// bridge validated. These tests pin the config contract, the stream tally and
// the two refusal paths, with the spawn injected so no model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  OPENCODE_STEP_CEILING,
  buildAgentMarkdown,
  buildOpencodeConfig,
  carrierToolGuidance,
  opencodeSessionId,
  runOpencodeDispatch,
  stripPromptFrontmatter,
  tallyStream,
  type CarrierRuntime,
} from "../../lib/engine/opencode-carrier.ts";
import { DispatchError } from "../../lib/engine/dispatch-error.ts";
import type { SpawnOptions, SpawnResult } from "../../lib/engine/spawn.ts";

function triageEnvelope(): Record<string, unknown> {
  return {
    operation_id: "op-1",
    ticket_id: "01",
    agent: "triage",
    status: "succeeded",
    proposed_state: "ready-to-refine",
    current_state_observed: "needs-triage",
    reason: "well-scoped feature",
    output_artifacts: [],
    evidence_refs: [],
    warnings: [],
    errors: [],
    created_at: "2026-10-22T00:00:00.000Z",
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
        similarity_reason: "no candidate covers static assets",
        recommended_action: "continue_investigation",
      },
      body_quote: "the app should serve static assets",
    },
  };
}

const PROMPT = `# Role

You are triage.

## Phase-1 user prompt

Triage the ticket.

### Context (rendered by l3sf dispatch)

- ticket_path: .scratch/todo-app/issues/01-static-assets.md
`;

// A dispatch resolves its route before it spawns, so every test in this file
// runs under a defined route. The route is set here rather than per test
// because a test that forgets it would fail on the route rather than on the
// behavior it is about.
process.env.L3SF_MODEL ??= "Ornith-1.5-35B-A3B-GGUF-Q4_K_M";
process.env.L3SF_OPENAI_BASE_URL ??= "http://lemonade:13305/v1";
process.env.L3SF_OPENAI_API_KEY ??= "sk-dummy";
delete process.env.L3SF_OPENCODE_MODEL;

function spawnResult(stdout: string): SpawnResult {
  return { stdout, stderr: "", exitCode: 0, durationMs: 1234, killedByTimeout: false };
}

// Reads the per-dispatch config from the spawn env and writes whatever the
// fake harness "submitted".
function fakeSpawn(
  write: (envelopeOut: string) => void,
): (options: SpawnOptions) => Promise<SpawnResult> {
  return async (options: SpawnOptions) => {
    const configPath = options.env?.OPENCODE_CONFIG;
    assert.ok(configPath, "the carrier must pass OPENCODE_CONFIG");
    const config = JSON.parse(readFileSync(configPath, "utf8")) as {
      mcp: Record<string, { environment: { L3SF_ENVELOPE_OUT: string } }>;
    };
    const envelopeOut = Object.values(config.mcp)[0]!.environment.L3SF_ENVELOPE_OUT;
    write(envelopeOut);
    return spawnResult(
      [
        JSON.stringify({ type: "step_finish", part: { reason: "tool-calls", tokens: { input: 100, output: 10 } } }),
        JSON.stringify({ type: "tool_use", part: { tool: "l3sf_read_file", state: { status: "completed" } } }),
        JSON.stringify({ type: "step_finish", part: { reason: "stop", tokens: { input: 200, output: 20 } } }),
      ].join("\n"),
    );
  };
}

// The carrier starts a private server and waits for the bridge before it
// prompts. These tests pin that ordering without a port, a model or a real
// bridge; `probeResults` decides how many polls report "not connected yet".
function fakeRuntime(probeResults: readonly boolean[] = [true]): CarrierRuntime & {
  probes: number;
  stopped: number;
} {
  let poll = 0;
  const recorder = {
    probes: 0,
    stopped: 0,
    async startBridgeServer() {
      return {
        url: "http://127.0.0.1:4444",
        password: "test-password",
        stop: () => {
          recorder.stopped += 1;
        },
      };
    },
    async probeBridge() {
      recorder.probes += 1;
      const result = probeResults[Math.min(poll, probeResults.length - 1)] ?? true;
      poll += 1;
      return result;
    },
  };
  return recorder;
}

test("carrier: the config scopes the bridge to one role", () => {
  const config = buildOpencodeConfig({
    role: "triage",
    workspaceRoot: "/tmp/ws",
    l3sfHome: "/opt/l3sf",
    envelopeOut: "/tmp/env.json",
    ticketPath: "/tmp/ws/.scratch/todo-app/issues/01-static-assets.md",
  }) as {
    mcp: Record<string, { cwd: string; command: string[]; environment: Record<string, string> }>;
  };
  const server = Object.values(config.mcp)[0]!;
  assert.equal(server.cwd, "/tmp/ws");
  assert.equal(server.command[server.command.length - 1], "/opt/l3sf/bin/l3sf-mcp.ts");
  assert.equal(server.environment.L3SF_DISPATCH_ROLE, "triage");
  assert.equal(server.environment.L3SF_ENVELOPE_OUT, "/tmp/env.json");
  assert.equal(server.environment.L3SF_WORKSPACE, "/tmp/ws");
  assert.equal(
    server.environment.L3SF_TICKET_PATH,
    "/tmp/ws/.scratch/todo-app/issues/01-static-assets.md",
  );
});

test("carrier: the invocation always names the model the route resolved", async () => {
  // Bug 01 of the 2026-10-24 sweep: the invocation named a model only when
  // `L3SF_OPENCODE_MODEL` was set, so the documented configuration produced a
  // dispatch the harness routed to a provider the operator never configured.
  // The flag is now unconditional.
  const runtime = fakeRuntime();
  const inner = fakeSpawn((out) => writeFileSync(out, JSON.stringify(triageEnvelope()), "utf8"));
  let argv: readonly string[] = [];

  await runOpencodeDispatch({
    role: "triage",
    prompt: PROMPT,
    workspaceRoot: process.cwd(),
    l3sfHome: "/opt/l3sf",
    runtime,
    threadId: "thread-model",
    spawn: async (options) => {
      argv = options.args ?? [];
      return inner(options);
    },
  });

  const flag = argv.indexOf("--model");
  assert.notEqual(flag, -1, "the invocation names a model");
  assert.equal(argv[flag + 1], "l3sf-openai/Ornith-1.5-35B-A3B-GGUF-Q4_K_M");
});

test("carrier: the agent file carries the system prompt and the builtin denials", () => {
  const markdown = buildAgentMarkdown({ role: "triage", systemPrompt: "You are triage." });
  assert.match(markdown, /^---\n/);
  assert.match(markdown, /mode: primary/);
  assert.match(markdown, new RegExp(`steps: ${OPENCODE_STEP_CEILING.triage}`));
  for (const builtin of ["read", "shell", "edit", "webfetch"]) {
    assert.match(markdown, new RegExp(`action: ${builtin}\\n    resource: "\\*"\\n    effect: deny`));
  }
  // `execute` must stay allowed: it is how the bridge's tools are reached.
  assert.doesNotMatch(markdown, /action: execute/);
  assert.match(markdown, /\n\nYou are triage\.\n$/);
});

test("carrier: the stream tally matches the native instrument", () => {
  const lines: string[] = [];
  const tally = tallyStream(
    [
      JSON.stringify({ type: "step_finish", part: { reason: "tool-calls", tokens: { input: 100, output: 10 } } }),
      JSON.stringify({ type: "tool_use", part: { tool: "l3sf_read_file", state: { status: "completed" } } }),
      JSON.stringify({ type: "tool_use", part: { tool: "l3sf_search_files", state: { status: "error" } } }),
      JSON.stringify({ type: "step_finish", part: { reason: "stop", tokens: { input: 200, output: 20 } } }),
      JSON.stringify({ type: "error", error: { message: "boom" } }),
      "not json",
    ].join("\n"),
    true,
    (line) => lines.push(line),
  );
  assert.equal(tally.steps, 2);
  assert.equal(tally.toolCalls, 2);
  assert.equal(tally.inputTokens, 300);
  assert.equal(tally.outputTokens, 30);
  assert.deepEqual(tally.errors, ["boom"]);
  assert.ok(lines.some((l) => l.startsWith("step 1 in=100 out=10")));
  assert.ok(lines.some((l) => l.includes("tool l3sf_search_files status=error")));
});

test("carrier: a submitted envelope is returned with its measurements", async () => {
  const result = await runOpencodeDispatch({
    role: "triage",
    prompt: PROMPT,
    workspaceRoot: process.cwd(),
    l3sfHome: "/opt/l3sf",
    runtime: fakeRuntime(),
    threadId: "thread-1",
    spawn: fakeSpawn((out) => writeFileSync(out, JSON.stringify(triageEnvelope()), "utf8")),
  });
  assert.equal(result.envelope.kind, "triage");
  assert.equal(result.steps, 2);
  assert.equal(result.inputTokens, 300);
  assert.equal(result.outputTokens, 30);
});

test("carrier: a run without submit_envelope is a typed refusal", async () => {
  await assert.rejects(
    () =>
      runOpencodeDispatch({
        role: "triage",
        prompt: PROMPT,
        workspaceRoot: process.cwd(),
        l3sfHome: "/opt/l3sf",
        runtime: fakeRuntime(),
        threadId: "thread-2",
        spawn: fakeSpawn(() => {}),
      }),
    (err: unknown) =>
      err instanceof DispatchError &&
      err.code === "ENVELOPE_NOT_SUBMITTED" &&
      err.message.includes("submit_envelope"),
  );
});

test("carrier: an envelope that fails its schema carries the issues", async () => {
  await assert.rejects(
    () =>
      runOpencodeDispatch({
        role: "triage",
        prompt: PROMPT,
        workspaceRoot: process.cwd(),
        l3sfHome: "/opt/l3sf",
        runtime: fakeRuntime(),
        threadId: "thread-3",
        spawn: fakeSpawn((out) => {
          const broken = triageEnvelope();
          delete broken.reason;
          writeFileSync(out, JSON.stringify(broken), "utf8");
        }),
      }),
    (err: unknown) => err instanceof DispatchError && err.code === "ENVELOPE_PARSE_FAILED",
  );
});

test("carrier: a L3SF thread id becomes a valid dispatch-directory key", () => {
  assert.equal(opencodeSessionId("triage-01"), "ses_triage_01");
  assert.equal(opencodeSessionId("ses_existing"), "ses_existing");
  assert.equal(opencodeSessionId("a/b c"), "ses_a_b_c");
});

test("carrier: the tally reports cache tokens alongside input and output", () => {
  const lines: string[] = [];
  const tally = tallyStream(
    JSON.stringify({
      type: "step_finish",
      part: { reason: "tool-calls", tokens: { input: 10, output: 2, cache: { read: 900, write: 7 } } },
    }),
    true,
    (line) => lines.push(line),
  );
  assert.equal(tally.cacheReadTokens, 900);
  assert.equal(tally.cacheWriteTokens, 7);
  assert.match(lines[0] ?? "", /in=10 out=2 cache_read=900 cache_write=7/);
});

test("carrier: the guidance names the exact code-mode call for every tool", () => {
  const guidance = carrierToolGuidance("triage");
  for (const tool of ["read_file", "search_files", "search_content", "write_todo"]) {
    assert.match(guidance, new RegExp(`tools\\.l3sf\\.${tool}\\(`));
  }
  // The prefixed name is what the tool list shows; the code-mode call drops it,
  // and the block says so rather than leaving the model to try it.
  assert.match(guidance, /`l3sf_read_file`/);
  assert.match(guidance, /`tools\.l3sf\.l3sf_read_file` does not\s+exist/);
});

test("carrier: the guidance shows the envelope called with its fields at the top level", () => {
  const guidance = carrierToolGuidance("triage");
  assert.match(guidance, /tools\.l3sf\.submit_envelope\(\{/);
  assert.match(guidance, /at the top level/);
  assert.match(guidance, /`\{ envelope: \{ \.\.\. \} \}` is rejected/);
});

test("carrier: the guidance lists the envelope's required fields from its schema", () => {
  const guidance = carrierToolGuidance("triage");
  assert.match(guidance, /The envelope requires: .*created_at/);
  assert.match(guidance, /`triage_analysis` requires: .*body_quote/);
  assert.match(guidance, /`triage_analysis\.duplicate_analysis` requires: .*recommended_action/);
  assert.match(
    guidance,
    /`triage_analysis\.duplicate_analysis\.recommended_action` is one of: link \| close_as_duplicate \| continue_investigation/,
  );
});

test("carrier: review is sized and its read-only toolset is mapped", () => {
  assert.equal(OPENCODE_STEP_CEILING.review, 40);
  const markdown = buildAgentMarkdown({ role: "review", systemPrompt: "You are review." });
  assert.match(markdown, /steps: 40/);
  const guidance = carrierToolGuidance("review");
  for (const tool of [
    "read_file",
    "search_files",
    "search_content",
    "inspect_git_diff",
    "write_todo",
    "context7_query",
  ]) {
    assert.match(guidance, new RegExp(`tools\\.l3sf\\.${tool}\\(`));
  }
  assert.doesNotMatch(guidance, /tools\.l3sf\.(shell|run_command|edit_file)\(/);
});

test("carrier: verify is sized and its command-running tools are mapped", () => {
  assert.equal(OPENCODE_STEP_CEILING.verify, 60);
  const markdown = buildAgentMarkdown({ role: "verify", systemPrompt: "You are verify." });
  assert.match(markdown, /steps: 60/);
  const guidance = carrierToolGuidance("verify");
  for (const tool of [
    "read_file",
    "search_files",
    "search_content",
    "run_tests",
    "run_typecheck",
    "run_command",
    "read_artifact",
    "write_todo",
  ]) {
    assert.match(guidance, new RegExp(`tools\\.l3sf\\.${tool}\\(`));
  }
  // run_command must be explicit because the model failed three times in the
  // corridor by passing the whole command line as the binary name.
  assert.match(guidance, /run_command/);
  assert.match(guidance, /command: "node", args: \["--version"\]/);
  assert.match(guidance, /not `\{ command: "node --version" \}`/);
});

test("carrier: a role without run_command gets no command guidance", () => {
  const guidance = carrierToolGuidance("triage");
  assert.doesNotMatch(guidance, /run_command/);
});

test("carrier: the role prompt's frontmatter is stripped from the agent body", () => {
  // The carrier writes its own frontmatter in the agent file. A body that
  // starts with `---` also reached the opencode CLI as a flag.
  const prompt = [
    "---",
    "description: Implement Sub-agent for the Local LLM Software Factory",
    "---",
    "",
    "# L3SF Implement Sub-agent",
    "",
    "Body.",
  ].join("\n");
  const stripped = stripPromptFrontmatter(prompt);
  assert.ok(!stripped.startsWith("---"));
  assert.match(stripped, /^# L3SF Implement Sub-agent/);
  // A prompt with no frontmatter is untouched.
  assert.equal(stripPromptFrontmatter("# L3SF Triage Sub-agent\n"), "# L3SF Triage Sub-agent\n");
});

test("carrier: the config sets no compaction policy of its own", () => {
  // ADR-0030 risk 4. The corridor never reached the harness's compaction
  // threshold (peak 83,162 of 131,072 tokens on implement, zero compaction
  // events), so L3SF's own 24k-char elision policy was retired without a
  // replacement. This pins that the carrier writes no override either: if
  // opencode's default changes, that is a visible decision, not a silent one.
  const config = buildOpencodeConfig({
    role: "implement",
    workspaceRoot: "/tmp/ws",
    l3sfHome: "/opt/l3sf",
    envelopeOut: "/tmp/env.json",
  });
  assert.equal("compaction" in config, false);
});

test("carrier: a replay cassette returns the canned envelope without spawning", async () => {
  // The default flip (ticket /32) makes the carrier the only path, so the
  // replay seam has to reach it. Without this the ~17 test files that drive
  // dispatch through L3SF_REPLAY_ENVELOPE would spawn a real opencode.
  const previous = process.env.L3SF_REPLAY_ENVELOPE;
  try {
    process.env.L3SF_REPLAY_ENVELOPE = JSON.stringify(triageEnvelope());
    let spawned = false;
    const result = await runOpencodeDispatch({
      role: "triage",
      prompt: PROMPT,
      workspaceRoot: process.cwd(),
      l3sfHome: "/opt/l3sf",
      runtime: fakeRuntime(),
      threadId: "thread-replay",
      spawn: async () => {
        spawned = true;
        throw new Error("the carrier must not spawn under replay");
      },
    });
    assert.equal(spawned, false);
    assert.equal(result.envelope.kind, "triage");
    assert.equal(result.steps, 0);
    assert.equal(result.inputTokens, 0);
  } finally {
    if (previous === undefined) delete process.env.L3SF_REPLAY_ENVELOPE;
    else process.env.L3SF_REPLAY_ENVELOPE = previous;
  }
});

test("carrier: a replay script hands out one envelope per dispatch", async () => {
  // REPLAY_SCRIPT is a JSON array with a sidecar cursor. The native path
  // advanced it when it built the stub model; the carrier must advance it
  // once per dispatch, or a two-dispatch cassette replays the same envelope.
  const dir = mkdtempSync(join(tmpdir(), "l3sf-carrier-replay-"));
  const scriptPath = join(dir, "script.json");
  const previous = process.env.REPLAY_SCRIPT;
  try {
    const first = { ...triageEnvelope(), operation_id: "op-first" };
    const second = { ...triageEnvelope(), operation_id: "op-second" };
    writeFileSync(scriptPath, JSON.stringify([first, second]), "utf8");
    process.env.REPLAY_SCRIPT = scriptPath;

    const a = await runOpencodeDispatch({
      role: "triage",
      prompt: PROMPT,
      workspaceRoot: process.cwd(),
      l3sfHome: "/opt/l3sf",
      runtime: fakeRuntime(),
      threadId: "thread-replay-1",
      spawn: async () => {
        throw new Error("the carrier must not spawn under replay");
      },
    });
    const b = await runOpencodeDispatch({
      role: "triage",
      prompt: PROMPT,
      workspaceRoot: process.cwd(),
      l3sfHome: "/opt/l3sf",
      runtime: fakeRuntime(),
      threadId: "thread-replay-2",
      spawn: async () => {
        throw new Error("the carrier must not spawn under replay");
      },
    });
    assert.equal(a.envelope.operation_id, "op-first");
    assert.equal(b.envelope.operation_id, "op-second");
    assert.equal(readFileSync(`${scriptPath}.state`, "utf8"), "2");
  } finally {
    if (previous === undefined) delete process.env.REPLAY_SCRIPT;
    else process.env.REPLAY_SCRIPT = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("carrier: the prompt is not sent until the bridge reports connected", async () => {
  // Ticket /33: the carrier used to spawn `run --standalone`, which started
  // serving the first prompt while the MCP client was still initializing. The
  // first `execute` then failed with `Unknown tool 'l3sf.read_file'` on every
  // dispatch. The gate is the fix: poll until connected, then prompt.
  const runtime = fakeRuntime([false, false, true]);
  const inner = fakeSpawn((out) => writeFileSync(out, JSON.stringify(triageEnvelope()), "utf8"));
  let argv: readonly string[] = [];
  let env: Readonly<Record<string, string>> | undefined;

  await runOpencodeDispatch({
    role: "triage",
    prompt: PROMPT,
    workspaceRoot: process.cwd(),
    l3sfHome: "/opt/l3sf",
    runtime,
    threadId: "thread-gate",
    spawn: async (options) => {
      argv = options.args ?? [];
      env = options.env;
      return inner(options);
    },
  });

  assert.equal(runtime.probes, 3, "the prompt waits for the third poll");
  assert.deepEqual(argv.slice(0, 3), ["run", "--server", "http://127.0.0.1:4444"]);
  assert.equal(argv.includes("--standalone"), false);
  assert.equal(env?.OPENCODE_PASSWORD, "test-password");
  assert.equal(runtime.stopped, 1, "the private server is stopped after the dispatch");
});

test("carrier: a bridge that never connects refuses before the prompt", async () => {
  const previous = process.env.L3SF_BRIDGE_READY_TIMEOUT_MS;
  const runtime = fakeRuntime([false]);
  let prompted = false;
  try {
    process.env.L3SF_BRIDGE_READY_TIMEOUT_MS = "300";
    await assert.rejects(
      async () =>
        runOpencodeDispatch({
          role: "triage",
          prompt: PROMPT,
          workspaceRoot: process.cwd(),
          l3sfHome: "/opt/l3sf",
          runtime,
          threadId: "thread-gate-timeout",
          spawn: async () => {
            prompted = true;
            throw new Error("the carrier must not prompt without the bridge");
          },
        }),
      (err: unknown) => {
        assert.ok(err instanceof DispatchError);
        assert.equal(err.code, "SPAWN_FAILED");
        assert.match(err.message, /did not report connected/);
        return true;
      },
    );
    assert.equal(prompted, false);
    assert.equal(runtime.stopped, 1);
  } finally {
    if (previous === undefined) delete process.env.L3SF_BRIDGE_READY_TIMEOUT_MS;
    else process.env.L3SF_BRIDGE_READY_TIMEOUT_MS = previous;
  }
});

test("carrier: an exhausted replay script refuses, it does not spawn", async () => {
  // The native loop's model slot threw when the script ran dry, and the
  // subgraph turned that into SPAWN_FAILED. The carrier must refuse the same
  // way: falling through to a real spawn would make a replay test quietly
  // depend on a live model (and on its latency).
  const dir = mkdtempSync(join(tmpdir(), "l3sf-carrier-replay-empty-"));
  const scriptPath = join(dir, "script.json");
  const previous = process.env.REPLAY_SCRIPT;
  try {
    writeFileSync(scriptPath, JSON.stringify([triageEnvelope()]), "utf8");
    process.env.REPLAY_SCRIPT = scriptPath;

    await runOpencodeDispatch({
      role: "triage",
      prompt: PROMPT,
      workspaceRoot: process.cwd(),
      l3sfHome: "/opt/l3sf",
      runtime: fakeRuntime(),
      threadId: "thread-replay-exhaust-1",
      spawn: async () => {
        throw new Error("the carrier must not spawn under replay");
      },
    });

    await assert.rejects(
      async () =>
        runOpencodeDispatch({
          role: "triage",
          prompt: PROMPT,
          workspaceRoot: process.cwd(),
          l3sfHome: "/opt/l3sf",
          runtime: fakeRuntime(),
          threadId: "thread-replay-exhaust-2",
          spawn: async () => {
            throw new Error("the carrier must not spawn under replay");
          },
        }),
      (err: unknown) => {
        assert.ok(err instanceof DispatchError);
        assert.equal(err.code, "SPAWN_FAILED");
        assert.match(err.message, /exhausted/);
        return true;
      },
    );
  } finally {
    if (previous === undefined) delete process.env.REPLAY_SCRIPT;
    else process.env.REPLAY_SCRIPT = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

