// Subprocess helper for the dispatch primitive (spec ID #11, #15; ticket 02).
//
// `run()` spawns `command args...`, captures stdout + stderr to strings, and
// kills the subprocess if no stdout is produced for `idleTimeoutMs`. The kill
// is observed in `result.killedByTimeout = true` so the dispatch primitive can
// translate a timeout into a `DispatchError("TIMEOUT")`.
//
// `idleTimeoutMs` defaults to 600_000 (10 min) matching sandcastle's pattern:
// opencode workers are streaming-LLM subprocesses, so an LLM that stops
// streaming is the canonical "hung" signal. A separate `completionTimeoutMs`
// would be the sandcastle `runAgent`-style ceiling on the full wall-clock; v1
// does not need it (the per-dispatch worker is short-lived by construction)
// but the parameter is reserved in the signature for future use.
//
// The subprocess is killed with SIGTERM after the idle timeout; if it refuses
// to exit within a short grace window the spawn escalates to SIGKILL.
import { spawn, type ChildProcess } from "node:child_process";

export const DEFAULT_IDLE_TIMEOUT_MS = 600_000;

export interface SpawnOptions {
  command: string;
  args?: readonly string[];
  env?: Readonly<Record<string, string>>;
  // Defaults to DEFAULT_IDLE_TIMEOUT_MS when undefined. The kill fires when no
  // new stdout chunk has arrived for this many milliseconds.
  idleTimeoutMs?: number;
  // Reserved for future use (sandcastle-style wall-clock ceiling). v1 ignores
  // it; included now so the signature is stable when a later ticket adds it.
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
    cwd,
  } = options;

  const start = Date.now();

  return await new Promise<SpawnResult>((resolve) => {
    let stdout = "";
    let stderr = "";
    let killedByTimeout = false;
    let settled = false;
    let idleTimer: NodeJS.Timeout | null = null;
    let killEscalateTimer: NodeJS.Timeout | null = null;

    const settle = (result: SpawnResult): void => {
      if (settled) return;
      settled = true;
      if (idleTimer !== null) clearTimeout(idleTimer);
      if (killEscalateTimer !== null) clearTimeout(killEscalateTimer);
      resolve(result);
    };

    const armIdleTimer = (): void => {
      if (idleTimer !== null) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        killedByTimeout = true;
        try {
          child.kill("SIGTERM");
        } catch {
          // Spawn may have already closed; ignore and let the close handler
          // settle with killedByTimeout still true.
        }
        // Escalate to SIGKILL if the child refuses to exit after SIGTERM.
        killEscalateTimer = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // same rationale as above
          }
        }, SIGKILL_GRACE_MS);
      }, idleTimeoutMs);
    };

    let child: ChildProcess;
    try {
      child = spawn(command, [...args], {
        stdio: ["ignore", "pipe", "pipe"],
        env: env !== undefined ? { ...env } : undefined,
        cwd,
      });
    } catch (err) {
      settle({
        stdout: "",
        stderr: err instanceof Error ? err.message : String(err),
        exitCode: null,
        durationMs: Date.now() - start,
        killedByTimeout: false,
      });
      return;
    }

    armIdleTimer();

    const stdoutStream = child.stdout;
    const stderrStream = child.stderr;
    if (stdoutStream === null || stderrStream === null) {
      settle({
        stdout: "",
        stderr: "spawn returned a child with null stdio streams",
        exitCode: null,
        durationMs: Date.now() - start,
        killedByTimeout: false,
      });
      return;
    }

    stdoutStream.setEncoding("utf8");
    stderrStream.setEncoding("utf8");

    stdoutStream.on("data", (chunk: string) => {
      stdout += chunk;
      armIdleTimer();
    });
    stderrStream.on("data", (chunk: string) => {
      stderr += chunk;
    });

    child.on("error", (err) => {
      settle({
        stdout,
        stderr: stderr + err.message,
        exitCode: null,
        durationMs: Date.now() - start,
        killedByTimeout,
      });
    });

    child.on("close", (code) => {
      settle({
        stdout,
        stderr,
        exitCode: code,
        durationMs: Date.now() - start,
        killedByTimeout,
      });
    });
  });
}