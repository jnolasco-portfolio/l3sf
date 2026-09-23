// Dispatch primitive — the only path a verb handler takes to invoke a Sub-agent
// (spec ID #11, #14–#17; ticket 02; ADR-0008). `runAgent({ role, prompt,
// promptArgs })` resolves the provider, renders the worker prompt, spawns the
// worker, and extracts the typed `<agent_result>` envelope from stdout.
//
// Subgraph branch (ticket 02): `role: "planner"` bypasses the subprocess path
// entirely — the dispatch builds the planner LangGraph subgraph
// (`lib/engine/langgraph/subgraphs/planner.ts`), invokes it in-process, and
// returns the flattened envelope its emit node produced. Planner is a
// standalone runtime exerciser, not a workflow role; every workflow role
// keeps the subprocess path until tickets 04-10 migrate them one by one.
//
// Rendered prompt shape:
//   <role prompt from agents/dsf-<role>.md, or `prompt` override>
//   + ENVELOPE_INSTRUCTION (one-line; tells the worker to emit the envelope)
//   + <promptArgs: the rendered context block>
//
// Carrier (ticket 01): the worker runs through the default `LocalProvider`
// (`lib/engine/providers/local.ts`) — a configured worker binary — until each
// role migrates to its LangGraph subgraph (tickets 04-10). The opencode
// provider and the harness env injection (`OPENCODE_CONFIG_DIR`,
// `OPENCODE_PERMISSION`, `OPENCODE_CONFIG_CONTENT`) are retired: the engine
// no longer couples to opencode, and `dsf boot-check` succeeds without it.
// A `LocalWorkspace` is constructed per call (rooted at `cwd`) and threaded
// through as the invocation's typed working surface — the abstract `Workspace`
// the per-role tool loops bind to in later tickets.
//
// Per-spawn surface (ticket 06 / ADR-0009, retired with ticket 01):
//   - `--auto` is still appended to every provider's argv for binary carriers
//     that understand it; a future ticket drops it with the last binary role.
//
// Failure modes (raised as `DispatchError` with one of the documented codes):
//   - OPENCODE_BIN_NOT_FOUND — provider cannot find its worker binary
//   - SPAWN_FAILED           — spawn() did not produce a child (ENOENT etc.)
//   - TIMEOUT                — the worker was killed by the idle watchdog
//   - ENVELOPE_EXTRACTION_FAILED — no <agent_result>...</agent_result> block on
//                                  stdout (covers both not-found and malformed
//                                  JSON; the underlying `ExtractError.code`
//                                  stays available on `cause`)
//   - ENVELOPE_VALIDATION_FAILED — the JSON parsed but failed Zod validation
//                                  (the issues stay available on `cause`)
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import type { LanguageModel } from "ai";

import {
  ENVELOPE_INSTRUCTION,
  extractEnvelope,
  isRateLimitedOutput,
  type Envelope,
  type ExtractError,
  type FlattenedEnvelope,
} from "./envelope.ts";
import { run as spawnRun, type SpawnOptions } from "./spawn.ts";
import { resolveProvider } from "./providers/types.ts";
import { merge, pickBy, isString } from "remeda";
import { resolveDsfHome } from "./dsf-home.ts";
import { buildDispatchWorkspace } from "./seams/workspace/factory.ts";
import { defaultPolicyGate } from "./seams/policy-gate.ts";
import { readDsfConfig } from "./dsf-config.ts";
import { buildPlannerSubgraph } from "./langgraph/subgraphs/planner.ts";
import { buildTriageSubgraph } from "./langgraph/subgraphs/triage.ts";
import { buildRefineSubgraph } from "./langgraph/subgraphs/refine.ts";
import { buildImplementSubgraph } from "./langgraph/subgraphs/implement.ts";
import { buildReviewSubgraph } from "./langgraph/subgraphs/review.ts";
import { buildVerifySubgraph } from "./langgraph/subgraphs/verify.ts";
import { buildMergeSubgraph } from "./langgraph/subgraphs/merge.ts";
import { buildCiSubgraph } from "./langgraph/subgraphs/ci.ts";
import { buildCheckpointer, type CheckpointerHandle } from "./langgraph/checkpointer.ts";
import { resolveReplayModel, resolveReplayEnvelope } from "./replay-cassette.ts";
import { getModel } from "../ai/provider.ts";
import "./providers/local.ts"; // side-effect: registers the seven role→local bindings

export type DispatchErrorCode =
  | "OPENCODE_BIN_NOT_FOUND"
  | "SPAWN_FAILED"
  | "TIMEOUT"
  | "ENVELOPE_EXTRACTION_FAILED"
  | "ENVELOPE_VALIDATION_FAILED"
  | "RATE_LIMITED";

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
  // Base backoff delay for transient-failure retries (default 5_000ms; doubled
  // each attempt). Tests pass 0 to keep retry-path assertions fast.
  retryDelayMs?: number;
  // Per-call provider hook. When set, the dispatch primitive calls this
  // instead of `resolveProvider(role)` so tests can stub the provider without
  // touching the global registry.
  provider?: ProviderDispatch;
  // Per-call override for `spawn.run()`. Used by tests that want to substitute
  // the subprocess lifecycle without changing the production code path.
  spawner?: (options: SpawnOptions) => Promise<SpawnResultLike>;
  // Working directory for the worker subprocess.
  cwd?: string;
  // Per-call override for `DSF_HOME`. Production callers leave this undefined;
  // the dispatch primitive resolves DSF_HOME from `bin/dsf.ts`'s
  // `import.meta.url` at startup (T07). Tests pass a fixed path so the harness
  // env is deterministic.
  dsfHomeOverride?: string;
  // Per-call override for the spawn argv. Production callers leave this
  // undefined; the dispatch primitive appends `--auto`. Tests pass a
  // custom argv array to assert the `--auto` injection (or to opt out
  // when the fixture does not expect it).
  argsOverride?: readonly string[];
  // Per-call model override for subgraph-driven roles (the planner today).
  // Production callers leave this undefined and the subgraph resolves its
  // model via `lib/ai/provider.ts:getModel(role)`. Tests inject a stub model
  // to drive the subgraph without a network.
  model?: LanguageModel;
  // Per-call Repository seam override (ticket 09). The deterministic merge
  // subgraph needs a Repository to run `git merge`. Production callers
  // leave this undefined and the dispatch primitive resolves the repo
  // from the workspace; tests inject a stub.
  repository?: import("./seams/repository.ts").Repository;
  // Per-call Sqlite checkpointer override (ticket 11). Production callers
  // leave this undefined and the dispatch primitive builds a checkpointer
  // from <DSF_HOME>/.runs/runs.db via `buildCheckpointer()`. Tests inject a
  // temp-dir-backed checkpointer.
  checkpointer?: import("./langgraph/checkpointer.ts").CheckpointerHandle;
  // Per-call threadId override (ticket 11). LangGraph persists the run
  // state under this key so a crashed process can resume by re-invoking
  // with the same threadId. Production callers derive this from
  // `<feature>-<NN>`; tests pass a literal.
  threadId?: string;
  // Per-ticket scope (ticket 12). When `dsf.config.json` `workspace.kind` is
  // "worktree", the dispatch constructs a `WorktreeWorkspace` at
  // `<DSF_HOME>/.worktrees/<feature>/<NN>/` for the call so the worker cannot
  // write outside its ticket's working tree. Production callers derive this
  // from the ticket path; tests pass a literal.
  ticketScope?: { readonly feature: string; readonly nn: string };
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
    tempFiles?: string[];
  };
}

const ROLE_PROMPT_FILENAME = (role: string): string => `dsf-${role}.md`;
const ROLE_PROMPT_SEARCH_DIRS = ["agents", ".opencode/agents"] as const;
const AUTO_FLAG = "--auto";

// The role prompt lookup walks up from `DSF_HOME` (the resolved install root;
// T07) looking for the first directory that contains a `package.json` — the
// "package root" that ships the bundled `agents/dsf-<role>.md` worker
// prompts. The search dirs (`agents/`, `.opencode/agents/`) are then resolved
// relative to that root. This makes the dispatch verb's `--cwd=<tempdir>`
// flag work when invoked from a per-ticket scratch directory — the role
// prompt still resolves to the harness's bundled worker prompts even though
// the ticket repo lives elsewhere. `DSF_HOME` is preferred over
// `process.cwd()` so a symlinked install (E3) resolves correctly. The dual
// path (`agents/` + `.opencode/agents/`) keeps the dispatch primitive
// compatible with both the pre-harness layout (agent prompts at
// `<DSF_HOME>/agents/`) and the harness-canonical layout (`.opencode/agents/`).

function findPackageRoot(dsfHome: string): string {
  let dir = resolvePath(dsfHome);
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(resolvePath(dir, "package.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return resolvePath(dsfHome);
}

function readRolePrompt(role: string, cwd: string | undefined, dsfHome: string): string {
  const workerCwd = cwd ?? process.cwd();
  const packageRoot = findPackageRoot(dsfHome);
  const searchRoots = [
    ...ROLE_PROMPT_SEARCH_DIRS.map((d) => resolvePath(dsfHome, d)),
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
      `(DSF_HOME: '${dsfHome}', package root: '${packageRoot}')`,
  );
}

function renderPrompt(
  input: RunAgentInput,
  cwd: string | undefined,
  dsfHome: string,
): string {
  const rolePrompt =
    input.prompt !== undefined ? input.prompt : readRolePrompt(input.role, cwd, dsfHome);
  const context = input.promptArgs ?? "";
  const trimmedContext = context.trim().length === 0 ? "" : `\n\n${context}`;
  return `${rolePrompt}\n\n${ENVELOPE_INSTRUCTION}${trimmedContext}`;
}

// Layers the provider env onto the parent process's env. The provider env
// wins over parent keys when both are set; the parent env wins for everything
// else (PATH, HOME, etc.) so the worker subprocess can still find its node
// binary on the host. There is no harness env layer anymore — the opencode
// env injection (OPENCODE_CONFIG_DIR / OPENCODE_PERMISSION /
// OPENCODE_CONFIG_CONTENT) was removed with ticket 01.
function mergeSpawnEnv(
  parentEnv: NodeJS.ProcessEnv,
  providerEnv: Record<string, string> | undefined,
): Record<string, string> {
  const parent = pickBy(parentEnv, isString) as Record<string, string>;
  return merge(parent, providerEnv ?? {});
}

// The dispatch primitive appends `--auto` to every provider's argv. The flag
// predates ticket 01 (an opencode-era auto-approval switch) and is retained
// for binary carriers that understand it; the per-call argv override lets
// tests opt out when the fixture does not expect the flag.
function appendAutoFlag(args: readonly string[]): readonly string[] {
  if (args.includes(AUTO_FLAG)) return args;
  return [...args, AUTO_FLAG];
}

// The planner branch returns the flat `FlattenedEnvelope` its emit node
// produces (the planner is not a workflow role — it is a standalone runtime
// exerciser, see subgraphs/planner.ts); every workflow role keeps returning
// the canonical `Envelope`. The overload lets callers with a literal
// `role: "planner"` see the flattened type without disturbing the union that
// the existing tests and verb handlers consume (which stay on `Envelope`).
export async function runAgent(input: RunAgentInput & { role: "planner" }): Promise<FlattenedEnvelope>;
export async function runAgent(input: RunAgentInput): Promise<Envelope>;
export async function runAgent(input: RunAgentInput): Promise<Envelope | FlattenedEnvelope> {
  if (input.role === "planner") {
    return runPlannerSubgraph(input);
  }
  if (input.role === "triage") {
    return runTriageSubgraph(input);
  }
  if (input.role === "refine") {
    return runRefineSubgraph(input);
  }
  if (input.role === "implement") {
    return runImplementSubgraph(input);
  }
  if (input.role === "review") {
    return runReviewSubgraph(input);
  }
  if (input.role === "verify") {
    return runVerifySubgraph(input);
  }
  if (input.role === "merge") {
    return runMergeSubgraph(input);
  }
  if (input.role === "ci") {
    return runCiSubgraph(input);
  }

  const cwd = input.cwd;
  const dsfHome = input.dsfHomeOverride ?? resolveDsfHome().resolved;

  // Retry configuration: max attempts and exponential backoff for transient
  // failures (TIMEOUT, RATE_LIMITED, and the no-envelope extraction class).
  // The base delay is 5 seconds; subsequent retries double (5s, 10s, 20s). This
  // covers slow LLM responses, rate limits on free-tier models like
  // openrouter/free, and the occasional garbage emission where the worker
  // produces no envelope at all (a stray `</agent_result>`, bare prose, or no
  // text events). Emissions that ARE present but wrong (malformed or
  // failing schema validation) stay terminal — those are systematic model bugs
  // and retrying them would mask the defect (see ADR-0010).
  const maxAttempts = 3;
  const baseDelayMs = input.retryDelayMs ?? 5_000;

  let lastError: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await runAgentInternal(input, cwd, dsfHome);
    } catch (err) {
      lastError = err;
      const shouldRetry =
        err instanceof DispatchError &&
        (err.code === "TIMEOUT" ||
          err.code === "RATE_LIMITED" ||
          isNoEnvelopeExtractionFailure(err));
      if (!shouldRetry || attempt >= maxAttempts) break;
      const delayMs = baseDelayMs * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  // All attempts exhausted — surface the last error.
  if (lastError instanceof DispatchError) throw lastError;
  throw lastError;
}

// Ticket 11: build (or reuse) the per-invocation Sqlite checkpointer, run the
// subgraph, and — when the dispatch primitive built the checkpointer itself —
// close it afterwards so the Sqlite file lock is released. Caller-injected
// checkpointers (tests, resumable orchestration) are owned by the caller: the
// dispatch primitive never closes those.
async function runWithCheckpointer<T>(
  input: RunAgentInput,
  run: (checkpointer: CheckpointerHandle) => Promise<T>,
): Promise<T> {
  const ownsCheckpointer = input.checkpointer === undefined;
  // Root the default checkpointer at the SAME dsfHome the dispatch resolved
  // (input.dsfHomeOverride or DSF_HOME), so the Sqlite DB always lands at
  // `<DSF_HOME>/.runs/runs.db` — never at process.cwd().
  const dsfHome = input.dsfHomeOverride ?? resolveDsfHome().resolved;
  const checkpointer = input.checkpointer ?? buildCheckpointer({ dsfHome });
  try {
    return await run(checkpointer);
  } finally {
    if (ownsCheckpointer) {
      checkpointer.close();
    }
  }
}

// Planner branch: builds the planner subgraph, drives it with the rendered
// prompt, and returns the flat envelope its emit node produced. The planner
// is an exerciser, not a worker role — callers pass a `prompt` (there is no
// `agents/dsf-planner.md` role prompt to fall back on).
async function runPlannerSubgraph(input: RunAgentInput): Promise<FlattenedEnvelope> {
  const cwd = input.cwd ?? process.cwd();
  const dsfHome = input.dsfHomeOverride ?? resolveDsfHome().resolved;
  const prompt = renderPrompt(input, cwd, dsfHome);

  return runWithCheckpointer(input, async (checkpointer) => {
    const graph = buildPlannerSubgraph({
      model: input.model,
      checkpointer: checkpointer.checkpointer,
    });
    const result = await graph.invoke({
      role: input.role,
      prompt,
      cwd,
      operation_id: randomUUID(),
    }, { configurable: { thread_id: input.threadId ?? `planner-default` } });

    const envelope = result.envelope;
    if (envelope === null) {
      throw new DispatchError(
        "SPAWN_FAILED",
        "planner",
        "planner subgraph completed without producing an envelope (emit node returned null)",
      );
    }
    return envelope;
  });
}

// Triage branch (ticket 04): the first workflow role to migrate off the
// subprocess carrier. A triage dispatch builds the triage LangGraph subgraph
// (`lib/engine/langgraph/subgraphs/triage.ts`), drives it with the rendered
// prompt, and returns the canonical envelope its emit node produced. No
// provider, no env injection, no spawn — the replay seams (REPLAY_SCRIPT /
// DSF_REPLAY_ENVELOPE) feed the subgraph's model slot instead of a mock
// worker binary.
async function runTriageSubgraph(input: RunAgentInput): Promise<Envelope> {
  const cwd = input.cwd ?? process.cwd();
  const dsfHome = input.dsfHomeOverride ?? resolveDsfHome().resolved;
  const prompt = renderPrompt(input, cwd, dsfHome);

  let model: LanguageModel;
  try {
    model = input.model ?? resolveReplayModel() ?? getModel("triage", cwd);
  } catch (err) {
    throw new DispatchError(
      "SPAWN_FAILED",
      "triage",
      "triage subgraph could not resolve a model (input.model / replay cassette / getModel)",
      err,
    );
  }

  return runWithCheckpointer(input, async (checkpointer) => {
    const graph = buildTriageSubgraph({
      model,
      checkpointer: checkpointer.checkpointer,
    });
    const result = await graph.invoke({
      role: input.role,
      prompt,
      cwd,
      operation_id: randomUUID(),
    }, { configurable: { thread_id: input.threadId ?? `triage-default` } });

    const envelope = result.envelope;
    if (envelope === null) {
      throw new DispatchError(
        "SPAWN_FAILED",
        "triage",
        "triage subgraph completed without producing an envelope (emit node returned null)",
      );
    }
    return envelope;
  });
}

async function runRefineSubgraph(input: RunAgentInput): Promise<Envelope> {
  const cwd = input.cwd ?? process.cwd();
  const dsfHome = input.dsfHomeOverride ?? resolveDsfHome().resolved;
  const prompt = renderPrompt(input, cwd, dsfHome);

  let model: LanguageModel;
  try {
    model = input.model ?? resolveReplayModel() ?? getModel("refine", cwd);
  } catch (err) {
    throw new DispatchError(
      "SPAWN_FAILED",
      "refine",
      "refine subgraph could not resolve a model (input.model / replay cassette / getModel)",
      err,
    );
  }

  return runWithCheckpointer(input, async (checkpointer) => {
    const graph = buildRefineSubgraph({
      model,
      checkpointer: checkpointer.checkpointer,
    });
    const result = await graph.invoke({
      role: input.role,
      prompt,
      cwd,
      operation_id: randomUUID(),
    }, { configurable: { thread_id: input.threadId ?? `refine-default` } });

    const envelope = result.envelope;
    if (envelope === null) {
      throw new DispatchError(
        "SPAWN_FAILED",
        "refine",
        "refine subgraph completed without producing an envelope (emit node returned null)",
      );
    }
    return envelope;
  });
}

async function runReviewSubgraph(input: RunAgentInput): Promise<Envelope> {
  const cwd = input.cwd ?? process.cwd();
  const dsfHome = input.dsfHomeOverride ?? resolveDsfHome().resolved;
  const prompt = renderPrompt(input, cwd, dsfHome);

  let model: LanguageModel;
  try {
    model = input.model ?? resolveReplayModel() ?? getModel("review", cwd);
  } catch (err) {
    throw new DispatchError(
      "SPAWN_FAILED",
      "review",
      "review subgraph could not resolve a model (input.model / replay cassette / getModel)",
      err,
    );
  }

  return runWithCheckpointer(input, async (checkpointer) => {
    const graph = buildReviewSubgraph({
      model,
      checkpointer: checkpointer.checkpointer,
    });
    const result = await graph.invoke({
      role: input.role,
      prompt,
      cwd,
      operation_id: randomUUID(),
    }, { configurable: { thread_id: input.threadId ?? `review-default` } });

    const envelope = result.envelope;
    if (envelope === null) {
      throw new DispatchError(
        "SPAWN_FAILED",
        "review",
        "review subgraph completed without producing an envelope (emit node returned null)",
      );
    }
    return envelope;
  });
}

async function runVerifySubgraph(input: RunAgentInput): Promise<Envelope> {
  const cwd = input.cwd ?? process.cwd();
  const dsfHome = input.dsfHomeOverride ?? resolveDsfHome().resolved;
  const prompt = renderPrompt(input, cwd, dsfHome);

  let model: LanguageModel;
  try {
    model = input.model ?? resolveReplayModel() ?? getModel("verify", cwd);
  } catch (err) {
    throw new DispatchError(
      "SPAWN_FAILED",
      "verify",
      "verify subgraph could not resolve a model (input.model / replay cassette / getModel)",
      err,
    );
  }

  return runWithCheckpointer(input, async (checkpointer) => {
    const graph = buildVerifySubgraph({
      model,
      checkpointer: checkpointer.checkpointer,
    });
    const result = await graph.invoke({
      role: input.role,
      prompt,
      cwd,
      operation_id: randomUUID(),
    }, { configurable: { thread_id: input.threadId ?? `verify-default` } });

    const envelope = result.envelope;
    if (envelope === null) {
      throw new DispatchError(
        "SPAWN_FAILED",
        "verify",
        "verify subgraph completed without producing an envelope (emit node returned null)",
      );
    }
    return envelope;
  });
}

async function runMergeSubgraph(input: RunAgentInput): Promise<Envelope> {
  // Replay fast path: the merge subgraph is deterministic (no LLM), so the
  // replay cassette is consumed directly as the envelope. This mirrors the
  // LLM-driven subgraphs' `resolveReplayModel()` path but skips the model
  // slot entirely (ticket 09).
  const replayJson = resolveReplayEnvelope();
  if (replayJson !== null) {
    try {
      const parsed = JSON.parse(replayJson);
      return parsed as Envelope;
    } catch (err) {
      throw new DispatchError(
        "ENVELOPE_EXTRACTION_FAILED",
        "merge",
        "replay envelope was malformed JSON",
        err,
      );
    }
  }

  const cwd = input.cwd ?? process.cwd();
  const dsfHome = input.dsfHomeOverride ?? resolveDsfHome().resolved;
  const prompt = renderPrompt(input, cwd, dsfHome);

  // The merge subgraph is deterministic (spec ID #15; ticket 09) — no model
  // resolution, no LLM. The Repository seam is wired through the dispatch
  // verb handler (T27/T28) and injected here; tests inject a stub via
  // input.repository. If no repository is available, we surface a clear
  // refusal rather than silently spawning a subprocess.
  const repository = input.repository;
  if (repository === undefined) {
    throw new DispatchError(
      "SPAWN_FAILED",
      "merge",
      "merge subgraph requires a Repository seam (input.repository or a registered factory)",
    );
  }

  return runWithCheckpointer(input, async (checkpointer) => {
    const graph = buildMergeSubgraph({
      repository,
      checkpointer: checkpointer.checkpointer,
    });
    const result = await graph.invoke({
      role: input.role,
      prompt,
      cwd,
      operation_id: randomUUID(),
    }, { configurable: { thread_id: input.threadId ?? `merge-default` } });

    const envelope = result.envelope;
    if (envelope === null) {
      throw new DispatchError(
        "SPAWN_FAILED",
        "merge",
        "merge subgraph completed without producing an envelope (emit node returned null)",
      );
    }
    return envelope;
  });
}

async function runCiSubgraph(input: RunAgentInput): Promise<Envelope> {
  // Replay fast path: CI is deterministic (no LLM), so the replay cassette
  // is consumed directly as the envelope (ticket 10).
  const replayJson = resolveReplayEnvelope();
  if (replayJson !== null) {
    try {
      const parsed = JSON.parse(replayJson);
      return parsed as Envelope;
    } catch (err) {
      throw new DispatchError(
        "ENVELOPE_EXTRACTION_FAILED",
        "ci",
        "replay envelope was malformed JSON",
        err,
      );
    }
  }

  const cwd = input.cwd ?? process.cwd();
  const dsfHome = input.dsfHomeOverride ?? resolveDsfHome().resolved;
  const prompt = renderPrompt(input, cwd, dsfHome);

  return runWithCheckpointer(input, async (checkpointer) => {
    const graph = buildCiSubgraph({
      cwd,
      checkpointer: checkpointer.checkpointer,
    });
    const result = await graph.invoke({
      role: input.role,
      prompt,
      cwd,
      operation_id: randomUUID(),
    }, { configurable: { thread_id: input.threadId ?? `ci-default` } });

    const envelope = result.envelope;
    if (envelope === null) {
      throw new DispatchError(
        "SPAWN_FAILED",
        "ci",
        "ci subgraph completed without producing an envelope (emit node returned null)",
      );
    }
    return envelope;
  });
}

async function runImplementSubgraph(input: RunAgentInput): Promise<Envelope> {
  const cwd = input.cwd ?? process.cwd();
  const dsfHome = input.dsfHomeOverride ?? resolveDsfHome().resolved;
  const prompt = renderPrompt(input, cwd, dsfHome);

  let model: LanguageModel;
  try {
    model = input.model ?? resolveReplayModel() ?? getModel("implement", cwd);
  } catch (err) {
    throw new DispatchError(
      "SPAWN_FAILED",
      "implement",
      "implement subgraph could not resolve a model (input.model / replay cassette / getModel)",
      err,
    );
  }

  return runWithCheckpointer(input, async (checkpointer) => {
    const graph = buildImplementSubgraph({
      model,
      checkpointer: checkpointer.checkpointer,
    });
    const result = await graph.invoke({
      role: input.role,
      prompt,
      cwd,
      operation_id: randomUUID(),
    }, { configurable: { thread_id: input.threadId ?? `implement-default` } });

    const envelope = result.envelope;
    if (envelope === null) {
      throw new DispatchError(
        "SPAWN_FAILED",
        "implement",
        "implement subgraph completed without producing an envelope (emit node returned null)",
      );
    }
    return envelope;
  });
}

async function runAgentInternal(
  input: RunAgentInput,
  cwd: string | undefined,
  dsfHome: string,
): Promise<Envelope> {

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

  // Ticket 01 + 12: construct the call's typed working surface per invocation
  // and thread it through the dispatch internals. The workspace is rooted at
  // the worker's `cwd` (falling back to `process.cwd()`), so the worker spawn
  // is rooted at the workspace path. Ticket 12: the dispatch reads
  // `dsf.config.json` `workspace.kind` (`local` default / `worktree` per
  // ticket) and threads the configured policy gate into every workspace op —
  // `worktree` mode isolates the worker inside a per-ticket git worktree.
  const cfg = readDsfConfig(cwd ?? process.cwd());
  const policyGate = defaultPolicyGate(cfg?.policy);
  const workspace = await buildDispatchWorkspace({
    cwd,
    dsfHome,
    workspaceConfig: cfg?.workspace,
    policyGate,
    ticketScope: input.ticketScope,
    runner: input.spawner,
  });
  const workerCwd = workspace.path;

  const prompt = renderPrompt(input, workerCwd, dsfHome);

  let providerSpawn: { command: string; args: string[]; env?: Record<string, string>; tempFiles?: string[] };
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

  const baseArgs = input.argsOverride ?? providerSpawn.args;
  const finalArgs = appendAutoFlag(baseArgs);
  const finalEnv = mergeSpawnEnv(process.env, providerSpawn.env);

  const spawnOptions: SpawnOptions = {
    command: providerSpawn.command,
    args: finalArgs,
    env: finalEnv,
    ...(input.idleTimeoutMs !== undefined ? { idleTimeoutMs: input.idleTimeoutMs } : {}),
    ...(workerCwd !== undefined ? { cwd: workerCwd } : {}),
  };

  const spawner = input.spawner ?? spawnRun;
  const result = await spawner(spawnOptions);

  // Clean up temp files created by the provider (e.g. long prompt files).
  const tempFiles = providerSpawn.tempFiles;
  if (tempFiles !== undefined && tempFiles.length > 0) {
    const { unlinkSync } = await import("node:fs");
    for (const fp of tempFiles) {
      try { unlinkSync(fp); } catch { /* already gone — ignore */ }
    }
  }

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
  // When the envelope is missing but stderr carries a rate-limit /
  // provider-exhaustion banner (e.g. opencode prints the whole-family
  // "All models exhausted" message to stderr while stdout stays empty),
  // classify as RATE_LIMITED so the refusal is actionable and the retry path
  // applies — mirroring the stdout detection in extractEnvelope.
  if (isRateLimitedOutput(result.stderr)) {
    throw new DispatchError(
      "RATE_LIMITED",
      input.role,
      `rate limit detected in worker stderr${stderrTailSuffix(result.stderr)}`,
      extract.error,
    );
  }
  const code = extractErrorToDispatchCode(extract.error);
  archiveFailedWorkerStdout(input, result.stdout);
  throw new DispatchError(
    code,
    input.role,
    `${extract.error.reason}${stderrTailSuffix(result.stderr)}${stdoutTailSuffix(result.stdout)}`,
    extract.error,
  );
}

// A short bounded tail of the worker's stderr, appended to extraction-failure
// reasons so the real cause (rate limit, cooldown, model error) is visible
// instead of only the stdout-scan result. Empty stderr yields an empty suffix.
function stderrTailSuffix(stderr: string): string {
  if (stderr.trim().length === 0) return "";
  const tail = stderr.slice(-400).trimEnd();
  return `; stderr: ${tail}`;
}

// A short bounded tail of the worker's stdout, appended to extraction-failure
// reasons so the malformed `<agent_result>` emission near the end of the
// output is visible instead of a bare "JSON.parse failed" reason.
function stdoutTailSuffix(stdout: string): string {
  if (stdout.trim().length === 0) return "";
  const tail = stdout.slice(-400).trimEnd();
  return `; stdout: ${tail}`;
}

// Persists the raw worker stdout to `<feature>/.dsf-debug/` when extraction
// fails so the malformed emission can be forensically inspected after the
// fact (the failure reason only carries a bounded tail). The location is
// derived from `ticket_path` in the rendered prompt args; when that cannot be
// resolved the archive is skipped rather than guessed at.
function archiveFailedWorkerStdout(
  input: RunAgentInput,
  stdout: string,
): void {
  if (stdout.length === 0) return;
  const match = /ticket_path:\s*(\S+)/.exec(input.promptArgs ?? "");
  const ticketPath = match?.[1];
  if (ticketPath === undefined) return;
  const featureDir = dirname(dirname(ticketPath));
  const debugDir = join(featureDir, ".dsf-debug");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const blobPath = join(debugDir, `${input.role}-${stamp}.stdout`);
  void import("node:fs/promises")
    .then(async (fs) => {
      await fs.mkdir(debugDir, { recursive: true });
      await fs.writeFile(blobPath, stdout, "utf8");
    })
    .catch(() => {
      // Archival is best-effort: a read-only scratch or a missing parent
      // must not turn an extraction failure into a secondary error.
    });
}

function extractErrorToDispatchCode(
  err: ExtractError,
): "ENVELOPE_EXTRACTION_FAILED" | "ENVELOPE_VALIDATION_FAILED" | "RATE_LIMITED" {
  if (err.code === "ENVELOPE_VALIDATION_FAILED") {
    return "ENVELOPE_VALIDATION_FAILED";
  }
  if (err.code === "RATE_LIMITED") {
    return "RATE_LIMITED";
  }
  return "ENVELOPE_EXTRACTION_FAILED";
}

// True when an extraction failure means the worker emitted NO envelope at all
// (`ENVELOPE_NOT_FOUND`); the model flaked and the next attempt usually
// succeeds, so `runAgent` retries this class. `ENVELOPE_MALFORMED_JSON` and
// `ENVELOPE_VALIDATION_FAILED` mean an envelope WAS emitted but is broken —
// those are systematic and must not be retried (ADR-0010).
function isNoEnvelopeExtractionFailure(err: DispatchError): boolean {
  if (err.code !== "ENVELOPE_EXTRACTION_FAILED") return false;
  if (!(err.cause instanceof Object)) return false;
  const cause = err.cause as { code?: unknown };
  return cause.code === "ENVELOPE_NOT_FOUND";
}

function isBinaryMissingError(err: unknown): boolean {
  if (err === null || typeof err !== "object") return false;
  const code = (err as { code?: unknown }).code;
  if (code === "OPENCODE_BIN_NOT_FOUND") return true;
  // The code spelling is a legacy of the retired opencode provider; the
  // LocalProvider's `WorkerBinaryNotFound` keeps it so the refusal contract
  // is unchanged. Any future provider can mark its own binary-missing
  // failure with the same `code`.
  return false;
}

