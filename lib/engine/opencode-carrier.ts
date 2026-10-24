// The opencode carrier for a role dispatch (ADR-0030, ticket
// `corridor-2026-10-22/25`).
//
// A role dispatch stops hosting its own tool loop. The engine writes a
// per-dispatch opencode config outside the workspace, starts a private
// `opencode serve` for that directory, waits until the MCP bridge reports
// connected, sends the prompt with `opencode run --server`, and reads the
// envelope the bridge validated and wrote to `DSF_ENVELOPE_OUT`. What DSF
// keeps is the state machine, the audit trail, the envelope schemas and the
// pinned checkout; what it stops owning is the loop, the guards, the
// compaction and the corrective re-parse.
import { execFileSync, spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { z } from "zod";

import { DispatchError } from "./dispatch-error.ts";
import { RoleEnvelopeSchema, type DispatchEnvelope } from "./envelope.ts";
import { ResearchArtifactSchema } from "../../skills/dsf-research/schemas.ts";
import { parseRolePromptSections } from "./langgraph/role-prompt-sections.ts";
import type { Role } from "./langgraph/roles.ts";
import { MCP_SERVER_NAME } from "../mcp/server.ts";
import { ROLE_TOOLING } from "./role-tooling.ts";
import { resolveReplayEnvelope, isReplayActive } from "./replay-cassette.ts";
import { run as spawnRun, type SpawnOptions, type SpawnResult } from "./spawn.ts";

// The step ceiling per role. Sized by the corridor rule: at least twice the
// longest legitimate observation for the role. Triage's longest observed run
// is 10 steps (run C), so 40 leaves room without letting a loop spin.
export const OPENCODE_STEP_CEILING: Readonly<Record<string, number>> = {
  triage: 40,
  // The 2026-10-22 corridor's native review run took 16 steps; 40 is 2.5x that
  // and still above this round's 25-step run. The rule (ADR-0030) is >=2x the
  // longest legitimate observation for the role, measured, not guessed.
  review: 40,
  // The 2026-10-22 corridor's native verify run took 27 steps; 60 is 2.2x that
  // and matches the sizing rule.
  verify: 60,
  // The 2026-10-22 corridor's native refine run took 8 steps for the whole
  // feature's spec; 40 is 5x that, and the refine role also carries a nested
  // research dispatch, which has its own ceiling.
  refine: 40,
  // Research runs nested inside refine. The corridor measured a research run
  // inside a refine at 8 steps of its own; 30 is nearly 4x that.
  research: 30,
  // The longest legitimate native implement run was 75 steps (854 s, a full
  // implementation from a fresh tree); the rule is 2x that. A smaller ceiling
  // would stop real work, which the corridor has already seen happen at 40
  // steps twice.
  implement: 150,
};

// Builtin tools the carrier denies so the role cannot touch the tree except
// through the bridge. `execute` is deliberately NOT denied: it is the code-mode
// entry point that exposes the bridge's tools, and denying it leaves the model
// with tool names it can only write as text. Measured on `Ornith-1.5-35B-A3B`
// and `Qwen3.6-35B-A3B`: with `execute` denied both emit
// `<tool_call><function=dsf_read_file>` as prose and the harness executes
// nothing; with it allowed both call the tools natively.
const DENIED_BUILTINS = [
  "read",
  "glob",
  "grep",
  "shell",
  "edit",
  "webfetch",
  "websearch",
  "skill",
  "subagent",
  "question",
] as const;

export interface OpencodeDispatchInput {
  readonly role: Role;
  /** The rendered prompt: role prompt file plus the dispatch context block. */
  readonly prompt: string;
  /** The tree the role runs in — the pinned checkout when one was created. */
  readonly workspaceRoot: string;
  /** `<DSF_HOME>`, where `bin/dsf-mcp.ts` lives. */
  readonly dsfHome: string;
  readonly threadId: string;
  /** The ticket this dispatch is about; the bridge checks `body_quote` against it. */
  readonly ticketPath?: string | null;
  /** Test seam: replaces the subprocess spawn. Defaults to the real spawn. */
  readonly spawn?: (options: SpawnOptions) => Promise<SpawnResult>;
  /** Test seam: replaces the private server and the bridge readiness probe. */
  readonly runtime?: CarrierRuntime;
}

export interface OpencodeDispatchResult {
  readonly envelope: DispatchEnvelope;
  readonly steps: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Prompt tokens served from the provider's cache; `inputTokens` excludes them. */
  readonly cacheReadTokens: number;
  readonly durationMs: number;
}

/** Whether the carrier writes its per-step tally to stderr. */
function carrierTraceEnabled(): boolean {
  return (process.env.DSF_TRACE_CARRIER ?? "").trim() === "1";
}

// The wall clock a single dispatch may take before the harness is killed. It
// is the carrier's replacement for the per-role budgets the native loop
// carried (ticket /32); `DSF_OPENCODE_IDLE_TIMEOUT_MS` overrides it.
export const OPENCODE_DISPATCH_IDLE_TIMEOUT_MS = 1_800_000;

// How long the private server may take to report `mcp connected` for the
// bridge before the dispatch is refused. The bridge answers `initialize` in
// ~240 ms on this host (tsx cold start included), so a minute is a ceiling on
// a wedged process, not a wait the happy path ever approaches.
export const BRIDGE_READY_TIMEOUT_MS = 60_000;

// The poll interval for `GET /api/mcp` while the bridge connects.
export const BRIDGE_READY_POLL_MS = 200;

/** A private `opencode serve` started for one dispatch directory. */
export interface BridgeServerHandle {
  readonly url: string;
  readonly password: string;
  stop(): void;
}

/**
 * The two process interactions the carrier cannot stub any other way: starting
 * the private server and asking it whether the bridge has connected. Split
 * from `spawn` so a test can pin the ordering (probe before prompt) without a
 * port, a model or a real bridge.
 */
export interface CarrierRuntime {
  startBridgeServer(args: {
    readonly dispatchDir: string;
    readonly env: Readonly<Record<string, string>>;
  }): Promise<BridgeServerHandle>;
  probeBridge(server: BridgeServerHandle): Promise<boolean>;
}

function basicAuth(password: string): string {
  return `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`;
}

/**
 * `opencode serve` prints the URL it bound and the password it minted, which
 * is why the port is `0`: the kernel picks a free one and the process reports
 * it. Both lines arrive before the server accepts requests.
 */
async function startBridgeServerReal(args: {
  readonly dispatchDir: string;
  readonly env: Readonly<Record<string, string>>;
}): Promise<BridgeServerHandle> {
  const child: ChildProcess = nodeSpawn("opencode", ["serve", "--port", "0"], {
    cwd: args.dispatchDir,
    env: args.env,
    // Its own process group, so `stop()` reaps the MCP bridge the server
    // spawned as well as the server itself.
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  const killGroup = (): void => {
    if (child.pid === undefined) return;
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  };

  return await new Promise<BridgeServerHandle>((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      killGroup();
      reject(new Error(`opencode serve printed no URL within ${BRIDGE_READY_TIMEOUT_MS} ms`));
    }, BRIDGE_READY_TIMEOUT_MS);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
      const url = /server listening on (\S+)/.exec(stdout)?.[1];
      const password = /server password (\S+)/.exec(stdout)?.[1];
      if (url === undefined || password === undefined) return;
      clearTimeout(timer);
      resolve({ url, password, stop: killGroup });
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", (err: Error) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("exit", (code: number | null) => {
      clearTimeout(timer);
      reject(new Error(`opencode serve exited with ${code ?? "null"}${stderr.trim().length > 0 ? `: ${stderr.trim().slice(0, 300)}` : ""}`));
    });
  });
}

async function probeBridgeReal(server: BridgeServerHandle): Promise<boolean> {
  try {
    const res = await fetch(`${server.url}/api/mcp`, {
      headers: { authorization: basicAuth(server.password) },
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return false;
    const body = (await res.json()) as {
      data?: readonly { name?: string; status?: { status?: string } }[];
    };
    return (body.data ?? []).some(
      (entry) => entry.name === MCP_SERVER_NAME && entry.status?.status === "connected",
    );
  } catch {
    return false;
  }
}

const DEFAULT_CARRIER_RUNTIME: CarrierRuntime = {
  startBridgeServer: startBridgeServerReal,
  probeBridge: probeBridgeReal,
};

async function startBridgeServer(
  runtime: CarrierRuntime,
  dispatchDir: string,
  env: Readonly<Record<string, string>>,
  role: Role,
): Promise<BridgeServerHandle> {
  try {
    return await runtime.startBridgeServer({ dispatchDir, env });
  } catch (err) {
    throw new DispatchError(
      "SPAWN_FAILED",
      role,
      `the private opencode server did not start: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * The gate from ticket /33. `GET /api/mcp` lists every configured server with
 * its status, and the bridge reads `connected` once its `initialize` handshake
 * has completed. Polling it is what makes the first prompt safe: a prompt sent
 * before that point gets a tool catalog without the bridge in it.
 */
async function waitForBridge(
  runtime: CarrierRuntime,
  server: BridgeServerHandle,
  role: Role,
  trace: boolean,
  log: (line: string) => void,
): Promise<void> {
  const timeoutMs = Number(process.env.DSF_BRIDGE_READY_TIMEOUT_MS ?? BRIDGE_READY_TIMEOUT_MS);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await runtime.probeBridge(server)) {
      if (trace) log(`bridge ${MCP_SERVER_NAME} connected`);
      return;
    }
    if (Date.now() >= deadline) {
      throw new DispatchError(
        "SPAWN_FAILED",
        role,
        `the ${MCP_SERVER_NAME} bridge did not report connected within ${timeoutMs} ms; ` +
          "the role would have run without its tools",
      );
    }
    await new Promise((resolve) => setTimeout(resolve, BRIDGE_READY_POLL_MS));
  }
}

/**
 * The per-dispatch opencode config. Written outside the workspace and passed
 * with `OPENCODE_CONFIG`, so neither the pinned checkout nor the target repo
 * gains a file.
 *
 * Exported for the tests: the shape is the contract between DSF and the
 * harness, and it is worth pinning without spawning a model.
 */
/**
 * The tool-name adapter the carrier appends to the role's system prompt.
 *
 * Exported for the tests: the names are the contract between the bridge, the
 * agent and the envelope sink.
 */
/**
 * The envelope's required fields, read from the same schema the bridge
 * advertises. The model otherwise builds the envelope by trial and error: the
 * measured triage runs spent 3–4 of every 9–22 steps on schema rejections that
 * named one missing key at a time. Rendering the required keys up front, from
 * the schema itself, removes that guessing and cannot drift from the validator.
 */
function envelopeFieldGuide(role: Role): string[] {
  const schema = sinkSchemaFor(role);
  if (schema === undefined || schema === null) return [];
  let root: JsonSchemaNode;
  try {
    root = z.toJSONSchema(schema as z.ZodTypeAny, { target: "draft-7" }) as JsonSchemaNode;
  } catch {
    return [];
  }
  const lines: string[] = [];
  const walk = (node: JsonSchemaNode, path: string, depth: number): void => {
    if (lines.length >= 8) return;
    const required = node.required ?? [];
    if (required.length > 0) {
      const label = path.length === 0 ? "The envelope" : `\`${path}\``;
      lines.push(`${label} requires: ${required.join(", ")}.`);
    }
    if (depth >= 2) return;
    for (const [key, child] of Object.entries(node.properties ?? {})) {
      if (child === null || typeof child !== "object") continue;
      if (child.properties === undefined && child.required === undefined) continue;
      walk(child, path.length === 0 ? key : `${path}.${key}`, depth + 1);
    }
  };
  walk(root, "", 0);
  if (lines.length === 0) return [];
  const enums: string[] = [];
  const collectEnums = (node: JsonSchemaNode, path: string, depth: number): void => {
    if (depth > 2 || enums.length >= 8) return;
    for (const [key, child] of Object.entries(node.properties ?? {})) {
      if (child === null || typeof child !== "object") continue;
      const childPath = path.length === 0 ? key : `${path}.${key}`;
      if (Array.isArray(child.enum)) {
        enums.push(`- \`${childPath}\` is one of: ${child.enum.join(" | ")}`);
      }
      if (child.properties !== undefined) collectEnums(child, childPath, depth + 1);
    }
  };
  collectEnums(root, "", 0);
  return [
    `${sinkLabel(role)} is validated against its schema before the bridge sees it:`,
    "",
    ...lines,
    ...(enums.length > 0 ? ["", "Allowed values:", ...enums] : []),
  ];
}

// The sink is the tool a role calls to hand its result back. Every role but
// research submits a dispatch envelope; research submits a ResearchArtifact,
// which is not an envelope and has no kind of its own.
export const SUBMIT_RESEARCH_ARTIFACT_TOOL_NAME = "submit_research_artifact";

function sinkToolName(role: Role): string {
  return role === "research" ? SUBMIT_RESEARCH_ARTIFACT_TOOL_NAME : "submit_envelope";
}

function sinkLabel(role: Role): string {
  return role === "research" ? "The research artifact" : "The envelope";
}

/** The schema the role's sink is validated against. */
function sinkSchemaFor(role: Role): z.ZodTypeAny | undefined {
  if (role === "research") return ResearchArtifactSchema;
  const schemas = RoleEnvelopeSchema as Readonly<Record<string, unknown>>;
  return schemas[role] as z.ZodTypeAny | undefined;
}

interface JsonSchemaNode {
  readonly required?: readonly string[];
  readonly enum?: readonly (string | number | boolean)[];
  readonly properties?: Readonly<Record<string, JsonSchemaNode>>;
}

/**
 * The role prompt files carry a YAML frontmatter block for the native path.
 * The carrier writes its own frontmatter in the agent file, so the role's
 * block is redundant in the body — and a body that starts with `---` is a
 * body the opencode CLI can read as a flag.
 */
export function stripPromptFrontmatter(text: string): string {
  const match = /^---\r?\n[\s\S]*?\r?\n---[^\S\r\n]*(\r?\n|$)/.exec(text);
  if (match === null) return text;
  return text.slice(match[0].length).replace(/^\s+/, "");
}

export function carrierToolGuidance(role: Role): string {
  const toolNames = ROLE_TOOLING[role].tools;
  const wireNames = toolNames.map((name) => `\`dsf_${name}\``);
  const mappings = toolNames.map((name) => `- \`dsf_${name}\` → \`tools.dsf.${name}({ ... })\``);
  return [
    "## Tools on this runtime",
    "",
    `The tool list shows these names: ${wireNames.join(", ")}, plus \`dsf_${sinkToolName(role)}\`.`,
    "Every call goes through `execute`, the code-mode tool. Inside it the server key is `dsf`",
    "and the tool name drops the `dsf_` prefix:",
    "",
    ...mappings,
    "",
    ...envelopeFieldGuide(role),
    "",
    "Return the tool's result from the `execute` call, for example:",
    "",
    "```js",
    "const result = await tools.dsf.read_file({ path: \"...\" });",
    "return result;",
    "```",
    "",
    "Pass the arguments at the top level. That holds for the result too:",
    "",
    "```js",
    `const r = await tools.dsf.${sinkToolName(role)}({`,
    ...(role === "research"
      ? [
          '  ticket_id: "...",',
          '  feature: "...",',
          "  // the artifact's remaining fields, at the top level",
        ]
      : [
          '  operation_id: "...",',
          '  ticket_id: "...",',
          "  // the envelope's remaining fields, at the top level",
        ]),
    "});",
    "return r;",
    "```",
    "",
    `Do not wrap the result: \`{ envelope: { ... } }\` is rejected and every required field reads`,
    "as missing. Do not use the prefixed name inside `execute`: `tools.dsf.dsf_read_file` does not",
    "exist. Do not write a tool call as text: no `<tool_call>` blocks, no `<function=...>` XML, no",
    "JSON tool call in your reply. A tool call that is not a native call does nothing and ends your",
    "turn.",
    ...(ROLE_TOOLING[role].tools.includes("run_command")
      ? [
          "",
          "`run_command` takes ONE binary name in `command` and every flag in `args`. A whole",
          "command line in `command` is refused:",
          "",
          "```js",
          'const v = await tools.dsf.run_command({ command: "node", args: ["--version"] });',
          "return v;",
          "```",
          "",
          "not `{ command: \"node --version\" }`. The binary must be on the allowlist; a refused",
          "binary is the tool's answer, not a bug to retry.",
        ]
      : []),
    "",
    `Submit the result by calling \`${sinkToolName(role)}\`, not by writing it in your reply, and`,
    "do not stop before calling it. If it rejects the result, the error names the field to fix —",
    "correct it and call again.",
  ].join("\n");
}

/**
 * Map a DSF thread id onto an opencode session id. opencode requires ids that
 * start with `ses`; a DSF thread id (`triage-01`) does not, and passing it
 * verbatim fails the run before the model is called.
 */
export function opencodeSessionId(threadId: string): string {
  if (/^ses/.test(threadId)) return threadId;
  const safe = threadId.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return `ses_${safe.length > 0 ? safe : "dispatch"}`;
}

/**
 * The argv that starts the MCP bridge. The tsx runner is not on PATH on a
 * dispatch host, so the bridge is started with DSF_HOME's own tsx when it is
 * installed there; `npx tsx` is the fallback for an install that keeps tsx on
 * PATH instead.
 */
export function bridgeCommand(dsfHome: string): string[] {
  const localTsx = join(dsfHome, "node_modules", ".bin", "tsx");
  const script = join(dsfHome, "bin", "dsf-mcp.ts");
  return existsSync(localTsx) ? [localTsx, script] : ["npx", "tsx", script];
}

/**
 * The agent definition. opencode 2.1.3 discovers agents from
 * `.opencode/agents/<name>.md` and ignores an inline `agents` map, so the
 * carrier writes a file into the per-dispatch project directory rather than
 * the role's workspace.
 */
export function buildAgentMarkdown(args: {
  role: Role;
  systemPrompt: string;
}): string {
  const frontmatter = [
    "---",
    `description: DSF ${args.role} role`,
    "mode: primary",
    `steps: ${OPENCODE_STEP_CEILING[args.role] ?? 40}`,
    "permissions:",
    ...DENIED_BUILTINS.map((action) => `  - action: ${action}\n    resource: "*"\n    effect: deny`),
    "---",
  ].join("\n");
  return `${frontmatter}\n\n${args.systemPrompt.trim()}\n`;
}

export function buildOpencodeConfig(args: {
  role: Role;
  workspaceRoot: string;
  dsfHome: string;
  envelopeOut: string;
  ticketPath?: string | null;
}): Record<string, unknown> {
  return {
    $schema: "https://opencode.ai/config.json",
    mcp: {
      [MCP_SERVER_NAME]: {
        type: "local",
        command: bridgeCommand(args.dsfHome),
        cwd: args.workspaceRoot,
        environment: {
          DSF_DISPATCH_ROLE: args.role,
          DSF_ENVELOPE_OUT: args.envelopeOut,
          DSF_WORKSPACE: args.workspaceRoot,
          ...(args.ticketPath !== undefined && args.ticketPath !== null
            ? { DSF_TICKET_PATH: args.ticketPath }
            : {}),
        },
      },
    },
  };
}

interface StreamTally {
  steps: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  toolCalls: number;
  errors: string[];
}

/**
 * Turn the harness's ndjson stream into the same instrument the native loop
 * prints, so the two carriers are compared on the same numbers.
 */
export function tallyStream(stream: string, trace: boolean, log: (line: string) => void): StreamTally {
  const tally: StreamTally = {
    steps: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    toolCalls: 0,
    errors: [],
  };
  for (const line of stream.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let event: unknown;
    try {
      event = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (typeof event !== "object" || event === null) continue;
    const record = event as {
      type?: string;
      part?: {
        tool?: string;
        state?: { status?: string };
        reason?: string;
        tokens?: {
          input?: number;
          output?: number;
          cache?: { read?: number; write?: number };
        };
      };
      error?: { message?: string; type?: string };
    };
    if (record.type === "step_finish") {
      tally.steps += 1;
      const input = record.part?.tokens?.input ?? 0;
      const output = record.part?.tokens?.output ?? 0;
      const cacheRead = record.part?.tokens?.cache?.read ?? 0;
      const cacheWrite = record.part?.tokens?.cache?.write ?? 0;
      tally.inputTokens += input;
      tally.outputTokens += output;
      tally.cacheReadTokens += cacheRead;
      tally.cacheWriteTokens += cacheWrite;
      if (trace) {
        log(
          `step ${tally.steps} in=${input} out=${output} ` +
            `cache_read=${cacheRead} cache_write=${cacheWrite} reason=${record.part?.reason ?? "?"}`,
        );
      }
    } else if (record.type === "tool_use") {
      tally.toolCalls += 1;
      if (trace) log(`tool ${record.part?.tool ?? "?"} status=${record.part?.state?.status ?? "?"}`);
    } else if (record.type === "error") {
      tally.errors.push(record.error?.message ?? "unknown error");
    }
  }
  return tally;
}

/**
 * Run one role dispatch on the opencode carrier and return its envelope.
 *
 * The envelope is the one the bridge wrote after validating it against the
 * role's own schema. A run that ends without it is a typed refusal, not a
 * null: the role either did not call `submit_envelope` or its envelope never
 * validated.
 *
 * A replay cassette (`DSF_REPLAY_ENVELOPE` / `REPLAY_SCRIPT`) short-circuits
 * the run: it returns the next canned envelope without spawning. The cassette
 * used to feed the native loop's model slot; now that the carrier is the only
 * path, it feeds the carrier. An exhausted cassette is a typed refusal, not a
 * fall-through to a real spawn: the old model slot threw the same way, and a
 * test run that quietly reached a live model would be a different run.
 */
export async function runOpencodeDispatch(
  input: OpencodeDispatchInput,
): Promise<OpencodeDispatchResult> {
  const replayed = resolveReplayEnvelope();
  if (replayed === null && isReplayActive()) {
    throw new DispatchError(
      "SPAWN_FAILED",
      input.role,
      "the replay cassette is exhausted — it holds no further dispatchable envelopes",
    );
  }
  if (replayed !== null) {
    return {
      envelope: JSON.parse(replayed) as DispatchEnvelope,
      steps: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      durationMs: 0,
    };
  }

  const sections = parseRolePromptSections(input.prompt);
  const baseSystem = stripPromptFrontmatter(
    sections.system.trim().length > 0 ? sections.system : input.prompt,
  );
  // The carrier's tool names differ from the ones the role prompts use: the
  // bridge prefixes every tool with the MCP server name (`dsf_read_file`), and
  // the envelope is a tool call rather than JSON in the final message. A local
  // model that is told `write_todo` but offered `dsf_write_todo` falls back to
  // its trained XML convention (`<tool_call><function=write_todo>`), which the
  // harness renders as text and never executes. Naming the tools the harness
  // actually exposes, and forbidding text tool calls, is the adapter.
  const systemPrompt = `${baseSystem.trim()}\n\n${carrierToolGuidance(input.role)}\n`;
  const userPrompt = (sections.user ?? systemPrompt).trim();

  // The dispatch project directory: opencode's cwd, the config, the agent
  // definition and the envelope sink. It is outside the role's workspace, so
  // neither the pinned checkout nor the target repo gains a file.
  // The directory is keyed by the thread id and recreated per dispatch: opencode
  // resolves `--session` inside the project it belongs to, so a random
  // directory would make a retry land in a different project and lose both the
  // session and the agent definition.
  const sessionId = opencodeSessionId(input.threadId);
  const dispatchDir = join(tmpdir(), `dsf-opencode-${input.role}-${sessionId}`);
  rmSync(dispatchDir, { recursive: true, force: true });
  mkdirSync(dispatchDir, { recursive: true });
  const configPath = join(dispatchDir, "opencode.json");
  const agentPath = join(dispatchDir, ".opencode", "agents", `dsf-${input.role}.md`);
  const envelopeOut = join(dispatchDir, "envelope.json");
  const trace = carrierTraceEnabled();
  const log = (line: string) => process.stderr.write(`[dsf ${input.role}] ${line}\n`);

  let server: BridgeServerHandle | null = null;
  try {
    // opencode discovers project agents only inside a project, and a project
    // is a git checkout; the directory itself is disposable.
    execFileSync("git", ["init", "-q"], { cwd: dispatchDir, stdio: "ignore" });
    mkdirSync(join(dispatchDir, ".opencode", "agents"), { recursive: true });
    writeFileSync(agentPath, buildAgentMarkdown({ role: input.role, systemPrompt }), "utf8");
    writeFileSync(
      configPath,
      `${JSON.stringify(
        buildOpencodeConfig({
          role: input.role,
          workspaceRoot: input.workspaceRoot,
          dsfHome: input.dsfHome,
          envelopeOut,
          ticketPath: input.ticketPath ?? null,
        }),
        null,
        2,
      )}\n`,
      "utf8",
    );

    const model = (process.env.DSF_OPENCODE_MODEL ?? "").trim();
    const runtime = input.runtime ?? DEFAULT_CARRIER_RUNTIME;
    const carrierEnv: Record<string, string> = {
      ...(process.env as Record<string, string>),
      OPENCODE_CONFIG: configPath,
      // `spawn.run` replaces the parent env when one is supplied, so PATH and
      // the model route's own variables must be carried through explicitly.
      // `PWD` must describe the child's cwd: opencode resolves the project
      // (and therefore the agent definitions) from `PWD`, so an inherited
      // value points at the wrong project and `--agent` fails with
      // `Agent not found`.
      PWD: dispatchDir,
    };

    // The bridge is a `local` MCP server, so opencode spawns it and used to
    // start serving the first prompt while the MCP client was still
    // initializing: every dispatch lost its first step to
    // `Unknown tool 'dsf.<name>'`, then healed on the next step with the same
    // code (ticket /33). Starting the server ourselves and waiting for the
    // bridge to report connected removes the race rather than retrying it.
    server = await startBridgeServer(runtime, dispatchDir, carrierEnv, input.role);
    await waitForBridge(runtime, server, input.role, trace, log);

    const args = [
      "run",
      // A private server per dispatch: the shared background server caches a
      // project's agent registry, so a dispatch directory reused across runs
      // can fail with `Agent not found` for an agent file that is on disk.
      // The server is the one started above, so its project is this
      // dispatch's directory and its bridge is already connected.
      "--server",
      server.url,
      "--agent",
      `dsf-${input.role}`,
      "--format",
      "json",
      // No `--session`: opencode 2.1.3 resolves an agent by the project a
      // session id belongs to, and a reused DSF thread id can point at a
      // session from an earlier (deleted) dispatch project — the run then
      // fails with `Agent not found` before the model is called. A fresh
      // session per dispatch is the correct behaviour until that is
      // understood; continuity is not worth a dispatch that cannot start.
      ...(model.length > 0 ? ["--model", model] : []),
      // `--` ends the option list. The prompt is the role's own text, and a
      // body that begins with a dash would otherwise be parsed as a flag:
      // the implement prompt's YAML frontmatter began with `---`, and
      // opencode answered "Unrecognized flag: ---" before the model ran.
      "--",
      userPrompt,
    ];

    const spawn = input.spawn ?? spawnRun;
    const result = await spawn({
      command: "opencode",
      args,
      cwd: dispatchDir,
      env: {
        ...carrierEnv,
        // The private server mints a password per start; the CLI refuses a
        // server that requires one unless it is handed the same value.
        OPENCODE_PASSWORD: server.password,
      },
      idleTimeoutMs: Number(
        process.env.DSF_OPENCODE_IDLE_TIMEOUT_MS ?? OPENCODE_DISPATCH_IDLE_TIMEOUT_MS,
      ),
    });

    if (process.env.DSF_OPENCODE_KEEP_DIR === "1") {
      writeFileSync(join(dispatchDir, "stdout.ndjson"), result.stdout, "utf8");
      writeFileSync(join(dispatchDir, "stderr.log"), result.stderr, "utf8");
    }
    const tally = tallyStream(result.stdout, trace, log);
    if (trace) {
      log(
        `loop end steps=${tally.steps} tool_calls=${tally.toolCalls} ` +
          `in=${tally.inputTokens} out=${tally.outputTokens} ` +
          `cache_read=${tally.cacheReadTokens} cache_write=${tally.cacheWriteTokens} ` +
          `wall=${result.durationMs}ms`,
      );
    }

    if (!existsSync(envelopeOut)) {
      throw new DispatchError(
        "ENVELOPE_NOT_SUBMITTED",
        input.role,
        `the ${input.role} run ended without submit_envelope (exit ${result.exitCode ?? "null"}, ` +
          `${tally.steps} steps, ${tally.toolCalls} tool calls` +
          `${tally.errors.length > 0 ? `, errors: ${tally.errors.join("; ")}` : ""}` +
          `${result.stderr.trim().length > 0 ? `, stderr: ${result.stderr.trim().slice(0, 300)}` : ""})`,
        { steps: tally.steps, tool_calls: tally.toolCalls, exit_code: result.exitCode },
      );
    }

    const parsed = RoleEnvelopeSchema[input.role as keyof typeof RoleEnvelopeSchema];
    if (parsed === undefined) {
      // A role with no envelope kind. Research is one: it produces a
      // `ResearchArtifact`, not a dispatch envelope, and the bridge wrapped it
      // in the synthetic envelope the native path produces. The bridge
      // validated the artifact before writing this file, so there is nothing
      // left to validate here.
      if (input.role !== "research") {
        throw new DispatchError(
          "ENVELOPE_PARSE_FAILED",
          input.role,
          `role '${input.role}' has no envelope schema`,
        );
      }
      return {
        envelope: JSON.parse(readFileSync(envelopeOut, "utf8")) as DispatchEnvelope,
        steps: tally.steps,
        inputTokens: tally.inputTokens,
        outputTokens: tally.outputTokens,
        cacheReadTokens: tally.cacheReadTokens,
        durationMs: result.durationMs,
      };
    }
    const envelope = parsed.safeParse(JSON.parse(readFileSync(envelopeOut, "utf8")));
    if (!envelope.success) {
      throw new DispatchError(
        "ENVELOPE_PARSE_FAILED",
        input.role,
        `the submitted ${input.role} envelope does not validate against its schema`,
        { issues: envelope.error.issues },
      );
    }

    return {
      envelope: envelope.data as DispatchEnvelope,
      steps: tally.steps,
      inputTokens: tally.inputTokens,
      outputTokens: tally.outputTokens,
      cacheReadTokens: tally.cacheReadTokens,
      durationMs: result.durationMs,
    };
  } finally {
    // The private server is per-dispatch; leaving it running would hold the
    // port and the MCP bridge child for the rest of the process's life.
    if (server !== null) server.stop();
    // `DSF_OPENCODE_KEEP_DIR=1` keeps the dispatch directory for diagnosis.
    if (process.env.DSF_OPENCODE_KEEP_DIR !== "1") {
      rmSync(dispatchDir, { recursive: true, force: true });
    }
  }
}
