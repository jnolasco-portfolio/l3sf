// Subprocess helper for the dispatch primitive (spec ID #11, #15; ticket 02).
//
// `run()` spawns `command args...` and captures stdout + stderr to strings.
// execa is the subprocess primitive: it unifies argument passing, env
// handling, output capture, spawn-failure classification (ENOENT/EACCES), and
// the optional wall-clock `completionTimeoutMs` ceiling — while still exposing
// the live Readable streams the idle watchdog drives off of.
//
// execa's `timeout` is a *wall-clock* limit, which is why the watchdog stays:
// the dispatch contract (ADR-0008/#11) is an *idle* timeout — kill only when
// no stdout has arrived for `idleTimeoutMs`. `run()` re-arms the watchdog on
// every stdout chunk and, on expiry, aborts the execa subprocess (SIGTERM,
// escalating to SIGKILL after a short grace). The abort is observed in
// `result.killedByTimeout = true` so the dispatch primitive can translate a
// timeout into a `DispatchError("TIMEOUT")`.
//
// `idleTimeoutMs` defaults to 1_800_000 (30 min) — covers slow free-model
// LLM calls (openrouter/openrouter/free can take 15+ min for complex role
// prompts + triage analysis). The previous 600_000 (10 min) ceiling caused
// timeouts during the 2026-09-19 E2E re-run on the first intake call.
import { execa, type Subprocess, type ExecaError } from "execa";

export const DEFAULT_IDLE_TIMEOUT_MS = 1_800_000;

/**
 * Idle timeout for a ROLE'S TOOL COMMAND (`run_command`, `run_tests`,
 * `run_typecheck`) — not for the agent spawn.
 *
 * The two have opposite shapes. The agent may be legitimately silent for
 * minutes while the model thinks, so its idle timeout is generous. A tool
 * command that has produced no output for two minutes is hung: a test file
 * that leaves a server listening, a prompt waiting on stdin, a watcher.
 *
 * Sized below the smallest role budget (`ROLE_TIME_BUDGET_MS.triage`/`.ci`,
 * 300 s) so a single hung command cannot consume a whole dispatch's budget.
 * The corridor run of 2026-10-22 is the observation: `run_command` inherited
 * the 1,800 s agent timeout, an implement dispatch called a command that
 * left a server listening, the call returned after 1,803 s of silence, and
 * the wall-clock budget fired at 2,271 s of 1,300 s. The budget's diagnosis
 * was "the work needs a smaller scope or a faster route" — the work was
 * fine; the command hung.
 *
 * `tests/engine/spawn-command-timeout.test.ts` pins both facts: the command
 * timeout fires, and it is smaller than every role budget.
 */
export const TOOL_IDLE_TIMEOUT_MS = 120_000;

export interface SpawnOptions {
  command: string;
  args?: readonly string[];
  env?: Readonly<Record<string, string>>;
  // Defaults to DEFAULT_IDLE_TIMEOUT_MS when undefined. The kill fires when no
  // new stdout chunk has arrived for this many milliseconds.
  idleTimeoutMs?: number;
  // Wall-clock ceiling on the whole spawn, backed by execa's `timeout`. The
  // working timeout is still `idleTimeoutMs`; this is a hard ceiling for the
  // rare case where an agent produces stdout forever without finishing.
  completionTimeoutMs?: number;
  cwd?: string;
}

export interface SpawnResult {
  stdout: string;
  stderr: string;
  // null when the subprocess could not be spawned (ENOENT, EACCES, ...).
  exitCode: number | null;
  // Wall-clock duration from spawn() to close (or kill).
  durationMs: number;
  // True when the subprocess was killed by the idle-timeout watchdog.
  killedByTimeout: boolean;
}

// How long after SIGTERM we wait before escalating to SIGKILL. Short on
// purpose — a stuck Sub-agent is not going to flush in 250ms; a long grace
// window only delays the timeout refusal reaching the caller.
const SIGKILL_GRACE_MS = 250;

export async function run(options: SpawnOptions): Promise<SpawnResult> {
  const {
    command,
    args = [],
    env,
    idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
    completionTimeoutMs,
    cwd,
  } = options;

  const start = Date.now();

  const abortCtrl = new AbortController();
  let killedByTimeout = false;
  let idleTimer: NodeJS.Timeout | null = null;

  const armIdleTimer = (): void => {
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      killedByTimeout = true;
      // execa abort() sends SIGTERM, escalating to SIGKILL after
      // forceKillAfterDelay if the child refuses to exit.
      abortCtrl.abort();
    }, idleTimeoutMs);
  };

  // Start the idle clock before the child exists so a never-talking child is
  // killed on schedule; every stdout chunk below pushes the deadline out.
  armIdleTimer();

  let subprocess: Subprocess;
  try {
    subprocess = execa(command, [...args], {
      env,
      // Match node's `spawn` semantics: a provided env *replaces* the parent
      // env (the dispatch primitive already bakes process.env into its env).
      extendEnv: false,
      cwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      // Keep the raw stdout bytes — the envelope parser trims itself, and
      // tests assert exact equality on stdout.
      stripFinalNewline: false,
      reject: false,
      cancelSignal: abortCtrl.signal,
      forceKillAfterDelay: SIGKILL_GRACE_MS,
      timeout: completionTimeoutMs ?? 0,
    });
  } catch (err) {
    // execa throws synchronously only for option-validation failures; surface
    // them the same way a failed spawn is surfaced (exitCode=null, reason in
    // stderr) so the dispatch primitive always sees a typed refusal.
    if (idleTimer !== null) clearTimeout(idleTimer);
    return {
      stdout: "",
      stderr: err instanceof Error ? err.message : String(err),
      exitCode: null,
      durationMs: Date.now() - start,
      killedByTimeout: false,
    };
  }

  // Re-arm the idle watchdog on stdout activity. execa captures the stream for
  // `result.stdout` internally; this extra listener only resets the deadline.
  subprocess.stdout?.on("data", () => {
    armIdleTimer();
  });

  const result = await subprocess;
  if (idleTimer !== null) clearTimeout(idleTimer);

  const exitCode = typeof result.exitCode === "number" ? result.exitCode : null;
  const stdout = typeof result.stdout === "string" ? result.stdout : "";
  let stderr = typeof result.stderr === "string" ? result.stderr : "";

  // Spawn failures (ENOENT/EACCES) surface as `result.failed` with no real
  // stderr; execa puts the reason in `shortMessage`. Preserve the
  // `exitCode: null` + non-empty stderr contract the dispatch primitive keys
  // off of for SPAWN_FAILED.
  if (exitCode === null && stderr === "" && isExecaError(result)) {
    stderr = result.shortMessage;
  }

  return {
    stdout,
    stderr,
    exitCode,
    durationMs: Date.now() - start,
    killedByTimeout,
  };
}

function isExecaError(result: unknown): result is ExecaError {
  return (result as ExecaError).shortMessage !== undefined;
}