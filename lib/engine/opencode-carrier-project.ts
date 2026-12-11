// Carrier project builder (ADR-0030).
//
// Builds the per-dispatch opencode project: a disposable temp directory that
// opencode treats as a git project (it discovers agents only inside projects).
// The directory holds the opencode config, the agent definition, and the
// envelope sink. It lives outside the role's workspace so neither the pinned
// checkout nor the target repo gains a file.
//
// The directory is keyed by the thread id and recreated per dispatch: opencode
// resolves `--session` inside the project it belongs to, so a random directory
// would make a retry land in a different project and lose both the session and
// the agent definition.

import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Role } from "./langgraph/roles.ts";
import { buildAgentMarkdown } from "./opencode-carrier.ts";
import { buildOpencodeConfig } from "./opencode-carrier.ts";
import { opencodeSessionId } from "./opencode-carrier.ts";
import type { CarrierRoute } from "./opencode-carrier-route.ts";

export interface DispatchProject {
  /** The temp directory opencode uses as its project root. */
  readonly dispatchDir: string;
  /** Path to the generated opencode.json. */
  readonly configPath: string;
  /** Path to the generated agent markdown. */
  readonly agentPath: string;
  /** Path where the bridge writes the submitted envelope. */
  readonly envelopeOut: string;
  /** Removes `dispatchDir` when called. Skipped when `L3SF_OPENCODE_KEEP_DIR=1`. */
  readonly cleanup: () => Promise<void>;
}

export interface BuildProjectInput {
  readonly role: Role;
  readonly threadId: string;
  readonly systemPrompt: string;
  readonly workspaceRoot: string;
  readonly l3sfHome: string;
  readonly ticketPath: string | null;
  /** The resolved route: the provider declaration the harness resolves the model against. */
  readonly route?: CarrierRoute;
}

/**
 * Creates a fresh dispatch project directory with the opencode config, agent
 * definition, and envelope sink. Initializes it as a git repo because opencode
 * discovers project agents only inside a project.
 */
export async function buildDispatchProject(input: BuildProjectInput): Promise<DispatchProject> {
  const sessionId = opencodeSessionId(input.threadId);
  const dispatchDir = join(tmpdir(), `l3sf-opencode-${input.role}-${sessionId}`);
  rmSync(dispatchDir, { recursive: true, force: true });
  mkdirSync(dispatchDir, { recursive: true, mode: 0o700 });
  const configPath = join(dispatchDir, "opencode.json");
  const agentPath = join(dispatchDir, ".opencode", "agents", `l3sf-${input.role}.md`);
  const envelopeOut = join(dispatchDir, "envelope.json");

  // opencode discovers project agents only inside a project, and a project
  // is a git checkout; the directory itself is disposable.
  execFileSync("git", ["init", "-q"], { cwd: dispatchDir, stdio: "ignore" });
  // The config carries the endpoint's credentials, so the directory and the
  // file that holds them are owner-only. The dispatch directory is
  // predictable from the thread id, and `L3SF_OPENCODE_KEEP_DIR=1` leaves it
  // behind after the run.
  mkdirSync(join(dispatchDir, ".opencode", "agents"), { recursive: true, mode: 0o700 });
  writeFileSync(
    agentPath,
    buildAgentMarkdown({ role: input.role, systemPrompt: input.systemPrompt }),
    { encoding: "utf8", mode: 0o600 },
  );
  writeFileSync(
    configPath,
    `${JSON.stringify(
      buildOpencodeConfig({
        role: input.role,
        workspaceRoot: input.workspaceRoot,
        l3sfHome: input.l3sfHome,
        envelopeOut,
        ticketPath: input.ticketPath,
        route: input.route,
      }),
      null,
      2,
    )}\n`,
    { encoding: "utf8", mode: 0o600 },
  );

  return {
    dispatchDir,
    configPath,
    agentPath,
    envelopeOut,
    cleanup: async () => {
      if (process.env.L3SF_OPENCODE_KEEP_DIR !== "1") {
        rmSync(dispatchDir, { recursive: true, force: true });
      }
    },
  };
}
