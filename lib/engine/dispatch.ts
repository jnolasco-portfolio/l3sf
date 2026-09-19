// Dispatch primitive — the only path a verb handler takes to invoke a Sub-agent
// (spec ID #11, #14–#17; ticket 02; ADR-0008). `runAgent({ role, prompt,
// promptArgs })` resolves the provider, renders the worker prompt, spawns the
// worker, and extracts the typed `<agent_result>` envelope from stdout.
//
// Rendered prompt shape:
//   <role prompt from agents/dsf-<role>.md, or `prompt` override>
//   + ENVELOPE_INSTRUCTION (one-line; tells the worker to emit the envelope)
//   + <promptArgs: the rendered context block>
//
// Failure modes (raised as `DispatchError` with one of the documented codes):
//   - OPENCODE_BIN_NOT_FOUND    — provider cannot find its binary
//   - SPAWN_FAILED              — spawn() did not produce a child (ENOENT etc.)
//   - TIMEOUT                   — the worker was killed by the idle watchdog
//   - ENVELOPE_EXTRACTION_FAILED — no <agent_result>...</agent_result> block on
//                                  stdout (covers both not-found and malformed
//                                  JSON; the underlying `ExtractError.code`
//                                  stays available on `cause`)
//   - ENVELOPE_VALIDATION_FAILED — the JSON parsed but failed Zod validation
//                                  (the issues stay available on `cause`)
import { readFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";

import {
  ENVELOPE_INSTRUCTION,
  extractEnvelope,
  type Envelope,
  type ExtractError,
} from "./envelope.ts";
import { run as spawnRun, type SpawnOptions } from "./spawn.ts";
import { resolveProvider } from "./providers/types.ts";
import "./providers/opencode.ts"; // side-effect: registers the six role→opencode bindings

export type DispatchErrorCode =
  | "OPENCODE_BIN_NOT_FOUND"
  | "SPAWN_FAILED"
  | "TIMEOUT"
  | "ENVELOPE_EXTRACTION_FAILED"
  | "ENVELOPE_VALIDATION_FAILED";

export class DispatchError extends Error {
  readonly code: DispatchErrorCode;
  readonly role: string;
  // Optional cause chain: a spawn error, an `ExtractError`, or a Zod issue list.
  // Tests and verb handlers read `cause.code`/`cause.issues` to render a
  // specific refusal.
  override readonly cause?: unknown;
  constructor(
    code: DispatchErrorCode,
    role: string,
    reason: string,
    cause?: unknown,
  ) {
    super(`dispatch(${role}): ${code} — ${reason}`);
    this.name = "DispatchError";
    this.code = code;
    this.role = role;
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}

export interface RunAgentInput {
  // The Sub-agent role. Picks the provider binding and the role-prompt file.
  role: string;
  // Overrides the role-prompt file (`agents/dsf-<role>.md`). When provided,
  // the dispatch primitive skips the file read and concatenates this string
  // directly with the envelope instruction + promptArgs. Use `prompt` to keep
  // a fixture (e.g. canned envelopes) decoupled from the on-disk prompt file.
  prompt?: string;
  // The rendered context block the Orchestrator hands to the worker (ticket
  // body, current state, audit trail summary, etc.). Appended after the
  // envelope instruction. Optional — verb handlers without a context block
  // pass undefined.
  promptArgs?: string;
  // Per-call idle-timeout override. Defaults to spawn.ts's 10-minute ceiling.
  idleTimeoutMs?: number;
  // Per-call provider hook. When set, the dispatch primitive calls this
  // instead of `resolveProvider(role)` so tests can stub the provider without
  // touching the global registry.
  provider?: ProviderDispatch;
  // Per-call override for `spawn.run()`. Used by tests that want to substitute
  // the subprocess lifecycle without changing the production code path.
  spawner?: (options: SpawnOptions) => Promise<SpawnResultLike>;
  // Working directory for the worker subprocess.
  cwd?: string;
}

export interface SpawnResultLike {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  killedByTimeout: boolean;
}

// The minimum the dispatch primitive needs from an AgentProvider. Defined here
// (not imported from providers/types.ts) so tests can pass a literal without
// depending on the provider registry.
export interface ProviderDispatch {
  name: string;
  spawn(input: { role: string; prompt: string }): {
    command: string;
    args: string[];
    env?: Record<string, string>;
  };
}

const ROLE_PROMPT_FILENAME = (role: string): string => `dsf-${role}.md`;
const ROLE_PROMPT_SEARCH_DIRS = ["agents", ".opencode/agents"] as const;

// The role prompt lookup walks up from the current process directory
// (`process.cwd()`, where the `dsf` CLI was invoked) looking for the first
// directory that contains a `package.json` — the "package root" that ships
// the bundled `agents/dsf-<role>.md` worker prompts. The search dirs
// (`agents/`, `.opencode/agents/`) are then resolved relative to that root.
// This makes the dispatch verb's `--cwd=<tempdir>` flag work when invoked
// from a per-ticket scratch directory — the role prompt still resolves to
// the package's bundled worker prompts even though the ticket repo lives
// elsewhere.
function findPackageRoot(startDir: string): string {
  let dir = resolvePath(startDir);
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(resolvePath(dir, "package.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return resolvePath(startDir);
}

function readRolePrompt(role: string, cwd: string | undefined): string {
  const workerCwd = cwd ?? process.cwd();
  const packageRoot = findPackageRoot(process.cwd());
  const searchRoots = [
    ...ROLE_PROMPT_SEARCH_DIRS.map((d) => resolvePath(workerCwd, d)),
    ...ROLE_PROMPT_SEARCH_DIRS.map((d) => resolvePath(packageRoot, d)),
  ];
  for (const root of searchRoots) {
    const candidate = resolvePath(root, ROLE_PROMPT_FILENAME(role));
    try {
      return readFileSync(candidate, "utf8");
    } catch {
      // try the next root
    }
  }
  throw new DispatchError(
    "SPAWN_FAILED",
    role,
    `role prompt file not found: looked for ${ROLE_PROMPT_FILENAME(role)} under ` +
      `${ROLE_PROMPT_SEARCH_DIRS.join(", ")} starting at '${workerCwd}' ` +
      `(package root: '${packageRoot}')`,
  );
}

function renderPrompt(
  input: RunAgentInput,
  cwd: string | undefined,
): string {
  const rolePrompt =
    input.prompt !== undefined ? input.prompt : readRolePrompt(input.role, cwd);
  const context = input.promptArgs ?? "";
  const trimmedContext = context.trim().length === 0 ? "" : `\n\n${context}`;
  return `${rolePrompt}\n\n${ENVELOPE_INSTRUCTION}${trimmedContext}`;
}

export async function runAgent(input: RunAgentInput): Promise<Envelope> {
  const cwd = input.cwd;

  let provider: ProviderDispatch;
  try {
    provider = input.provider ?? resolveProvider(input.role);
  } catch (err) {
    // `resolveProvider` raises a plain Error when no provider is registered
    // for the role. Surface it as a SPAWN_FAILED DispatchError so verb
    // handlers always see a typed refusal.
    throw new DispatchError(
      "SPAWN_FAILED",
      input.role,
      err instanceof Error ? err.message : String(err),
      err,
    );
  }

  const prompt = renderPrompt(input, cwd);

  let providerSpawn: { command: string; args: string[]; env?: Record<string, string> };
  try {
    providerSpawn = provider.spawn({ role: input.role, prompt });
  } catch (err) {
    // Only treat binary-resolution failures as OPENCODE_BIN_NOT_FOUND.
    // Anything else the provider throws (e.g. a future codex/claude-code
    // provider missing an API key) is the provider's own classification —
    // surface the underlying message verbatim.
    const code = isBinaryMissingError(err)
      ? "OPENCODE_BIN_NOT_FOUND"
      : "SPAWN_FAILED";
    throw new DispatchError(
      code,
      input.role,
      err instanceof Error ? err.message : String(err),
      err,
    );
  }

  const spawnOptions: SpawnOptions = {
    command: providerSpawn.command,
    args: providerSpawn.args,
    env: providerSpawn.env,
    ...(input.idleTimeoutMs !== undefined ? { idleTimeoutMs: input.idleTimeoutMs } : {}),
    ...(cwd !== undefined ? { cwd } : {}),
  };

  const spawner = input.spawner ?? spawnRun;
  const result = await spawner(spawnOptions);

  if (result.exitCode === null && !result.killedByTimeout) {
    throw new DispatchError(
      "SPAWN_FAILED",
      input.role,
      `spawn produced no child (exit_code=null, killedByTimeout=false); stderr: ${result.stderr}`,
    );
  }
  if (result.killedByTimeout) {
    throw new DispatchError(
      "TIMEOUT",
      input.role,
      `worker produced no stdout for ${input.idleTimeoutMs ?? "the configured"} ms; killed via SIGTERM/SIGKILL`,
    );
  }

  const extract = extractEnvelope(result.stdout);
  if ("envelope" in extract) {
    return extract.envelope;
  }
  const code = extractErrorToDispatchCode(extract.error);
  throw new DispatchError(code, input.role, extract.error.reason, extract.error);
}

function extractErrorToDispatchCode(
  err: ExtractError,
): "ENVELOPE_EXTRACTION_FAILED" | "ENVELOPE_VALIDATION_FAILED" {
  if (err.code === "ENVELOPE_VALIDATION_FAILED") {
    return "ENVELOPE_VALIDATION_FAILED";
  }
  return "ENVELOPE_EXTRACTION_FAILED";
}

function isBinaryMissingError(err: unknown): boolean {
  if (err === null || typeof err !== "object") return false;
  const code = (err as { code?: unknown }).code;
  if (code === "OPENCODE_BIN_NOT_FOUND") return true;
  // The opencode provider throws a typed error class named
  // `OpencodeBinaryNotFound` (code = "OPENCODE_BIN_NOT_FOUND"). Any future
  // provider can mark its own binary-missing failure with the same `code`.
  return false;
}