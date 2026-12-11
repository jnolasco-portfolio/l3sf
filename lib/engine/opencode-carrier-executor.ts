// Carrier dispatch executor (ADR-0030).
//
// Spawns `opencode run --server <url> --agent l3sf-<role>` against a prepared
// project and bridge, then reads and validates the envelope the bridge wrote.
// The executor owns the subprocess lifecycle, stream tallying, and envelope
// validation — everything after the bridge is connected.

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import { DispatchError } from "./dispatch-error.ts";
import { RoleEnvelopeSchema, type DispatchEnvelope } from "./envelope.ts";
import type { Role } from "./langgraph/roles.ts";
import { tallyStream } from "./opencode-carrier.ts";
import { OPENCODE_DISPATCH_IDLE_TIMEOUT_MS } from "./opencode-carrier.ts";
import { run as spawnRun, type SpawnOptions, type SpawnResult } from "./spawn.ts";
import type { BridgeServerHandle } from "./opencode-carrier.ts";
import type { OpencodeDispatchResult } from "./opencode-carrier.ts";
import type { CarrierRoute } from "./opencode-carrier-route.ts";

export interface DispatchExecutorInput {
  readonly role: Role;
  readonly userPrompt: string;
  readonly project: {
    dispatchDir: string;
    envelopeOut: string;
    cleanup: () => Promise<void>;
  };
  readonly server: BridgeServerHandle;
  readonly carrierEnv: Record<string, string>;
  /** The resolved route: the harness model id the invocation names. */
  readonly route?: CarrierRoute;
  readonly spawn?: (options: SpawnOptions) => Promise<SpawnResult>;
}

/**
 * Runs `opencode run` against the prepared project and bridge, tallies the
 * stream, validates the envelope, and returns the result. The caller is
 * responsible for stopping the server and cleaning up the project.
 */
export async function runDispatch(input: DispatchExecutorInput): Promise<OpencodeDispatchResult> {
  const { role, userPrompt, project, server, carrierEnv, spawn } = input;
  const route = input.route;
  const trace = (process.env.L3SF_TRACE_CARRIER ?? "").trim() === "1";
  const log = (line: string) => process.stderr.write(`[l3sf ${role}] ${line}\n`);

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
    `l3sf-${role}`,
    "--format",
    "json",
    // The model is always named. Leaving it off lets the harness resolve one
    // from its own registry and the ambient environment — on the 2026-10-24
    // sweep that put a dispatch on a hosted provider the operator never
    // configured, with that provider's model and that provider's billing.
    ...(route === undefined ? [] : ["--model", route.modelId]),
    // No `--session`: opencode 2.1.3 resolves an agent by the project a
    // session id belongs to, and a reused L3SF thread id can point at a
    // session from an earlier (deleted) dispatch project — the run then
    // fails with `Agent not found` before the model is called. A fresh
    // session per dispatch is the correct behaviour until that is
    // understood; continuity is not worth a dispatch that cannot start.
    // `--` ends the option list. The prompt is the role's own text, and a
    // body that begins with a dash would otherwise be parsed as a flag:
    // the implement prompt's YAML frontmatter began with `---`, and
    // opencode answered "Unrecognized flag: ---" before the model ran.
    "--",
    userPrompt,
  ];

  const spawner = spawn ?? spawnRun;
  const result = await spawner({
    command: "opencode",
    args,
    cwd: project.dispatchDir,
    env: {
      ...carrierEnv,
      // The private server mints a password per start; the CLI refuses a
      // server that requires one unless it is handed the same value.
      OPENCODE_PASSWORD: server.password,
    },
    idleTimeoutMs: Number(
      process.env.L3SF_OPENCODE_IDLE_TIMEOUT_MS ?? OPENCODE_DISPATCH_IDLE_TIMEOUT_MS,
    ),
  });

  if (process.env.L3SF_OPENCODE_KEEP_DIR === "1") {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(project.dispatchDir, "stdout.ndjson"), result.stdout, "utf8");
    writeFileSync(join(project.dispatchDir, "stderr.log"), result.stderr, "utf8");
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

  if (!existsSync(project.envelopeOut)) {
    throw new DispatchError(
      "ENVELOPE_NOT_SUBMITTED",
      role,
      `the ${role} run ended without submit_envelope (exit ${result.exitCode ?? "null"}, ` +
        `${tally.steps} steps, ${tally.toolCalls} tool calls` +
        `${tally.errors.length > 0 ? `, errors: ${tally.errors.join("; ")}` : ""}` +
        `${result.stderr.trim().length > 0 ? `, stderr: ${result.stderr.trim().slice(0, 300)}` : ""})`,
      { steps: tally.steps, tool_calls: tally.toolCalls, exit_code: result.exitCode },
    );
  }

  const parsed = RoleEnvelopeSchema[role as keyof typeof RoleEnvelopeSchema];
  if (parsed === undefined) {
    // A role with no envelope kind. Research is one: it produces a
    // `ResearchArtifact`, not a dispatch envelope, and the bridge wrapped it
    // in the synthetic envelope the native path produces. The bridge
    // validated the artifact before writing this file, so there is nothing
    // left to validate here.
    if (role !== "research") {
      throw new DispatchError(
        "ENVELOPE_PARSE_FAILED",
        role,
        `role '${role}' has no envelope schema`,
      );
    }
    return {
      envelope: JSON.parse(readFileSync(project.envelopeOut, "utf8")) as DispatchEnvelope,
      steps: tally.steps,
      inputTokens: tally.inputTokens,
      outputTokens: tally.outputTokens,
      cacheReadTokens: tally.cacheReadTokens,
      durationMs: result.durationMs,
    };
  }
  const envelope = parsed.safeParse(JSON.parse(readFileSync(project.envelopeOut, "utf8")));
  if (!envelope.success) {
    throw new DispatchError(
      "ENVELOPE_PARSE_FAILED",
      role,
      `the submitted ${role} envelope does not validate against its schema`,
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
}
