// Carrier bridge launcher (ADR-0030).
//
// Starts the private `opencode serve` for a dispatch project and waits until
// the MCP bridge reports connected. The bridge must be connected before the
// prompt is sent: starting the server and the run concurrently used to cause
// every dispatch to lose its first step to `Unknown tool 'l3sf.<name>'` (ticket
// /33). The gate removes the race by sequencing start → probe → run.

import type { Role } from "./langgraph/roles.ts";
import {
  carrierTraceEnabled,
  startBridgeServer,
  waitForBridge,
  type CarrierRuntime,
  type BridgeServerHandle,
} from "./opencode-carrier.ts";

export interface BridgeLaunchResult {
  readonly server: BridgeServerHandle;
  /**
   * The environment passed to `opencode run`. Carries the server's password so
   * the CLI authenticates against the private server, and `PWD` so opencode
   * resolves the right project.
   */
  readonly carrierEnv: Record<string, string>;
}

/**
 * Starts the private bridge server for `project.dispatchDir` and polls until
 * the MCP bridge reports connected. Returns the server handle and the env to
 * pass to the subprocess.
 */
export async function launchBridge(
  project: { dispatchDir: string; configPath: string },
  runtime: CarrierRuntime,
  role: Role,
): Promise<BridgeLaunchResult> {
  const carrierEnv: Record<string, string> = {
    ...(process.env as Record<string, string>),
    OPENCODE_CONFIG: project.configPath,
    // `spawn.run` replaces the parent env when one is supplied, so PATH and
    // the model route's own variables must be carried through explicitly.
    // `PWD` must describe the child's cwd: opencode resolves the project
    // (and therefore the agent definitions) from `PWD`, so an inherited
    // value points at the wrong project and `--agent` fails with
    // `Agent not found`.
    PWD: project.dispatchDir,
  };

  // The bridge is a `local` MCP server, so opencode spawns it and used to
  // start serving the first prompt while the MCP client was still
  // initializing: every dispatch lost its first step to
  // `Unknown tool 'l3sf.<name>'`, then healed on the next step with the same
  // code (ticket /33). Starting the server ourselves and waiting for the
  // bridge to report connected removes the race rather than retrying it.
  const server = await startBridgeServer(runtime, project.dispatchDir, carrierEnv, role);
  const trace = carrierTraceEnabled();
  const log = (line: string) => process.stderr.write(`[l3sf ${role}] ${line}\n`);
  try {
    await waitForBridge(runtime, server, role, trace, log);
  } catch (err) {
    // The bridge never connected. The caller never receives the handle, so
    // stopping here is the only chance to release the port and the MCP
    // bridge child.
    server.stop();
    throw err;
  }

  return { server, carrierEnv };
}
