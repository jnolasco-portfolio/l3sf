// LocalProvider — the default worker carrier (ticket 01, spec ID #4, #18,
// Implementation Decision 13). Replaces the retired opencode provider as the
// engine's per-role worker spawn. It resolves the worker binary from the
// `OPENCODE_BIN` env override (kept as the legacy test seam name — the replay
// harness and the spawn fixtures point it at mock binaries), then hands the
// rendered prompt to the worker as a positional argument.
//
// The provider never resolves the prompt (the dispatch primitive owns prompt
// rendering) and never runs the subprocess (the dispatch primitive owns
// `spawn.run()`). Its only job is `spawn({ role, prompt }) → { command, args }`.
//
// The per-role subgraph carriers (tickets 04-10) replace this seam role by
// role; roles not yet migrated keep running through a configured worker
// binary. Unlike the opencode provider, there is NO `which opencode` PATH
// discovery and NO package.json `dsf.opencodeBin` walk: the harness no longer
// requires any external binary for `dsf boot-check`, and a missing
// `OPENCODE_BIN` refuses with a typed error instead of searching the host.
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

import {
  type AgentProvider,
  type ProviderSpawnArgs,
  type ProviderSpawnResult,
  _registerDefaultRoles,
} from "./types.ts";

const PROVIDER_NAME = "local";
const AGENT_FLAG = "--agent";
const RUN_SUBCOMMAND = "run";

// Threshold in characters: prompts longer than this are written to a temp
// file and passed via `@<path>` syntax because the worker binary's argument
// parser may drop or hang on long positional arguments (> ~200 chars).
const PROMPT_FILE_THRESHOLD = 200;

// Refusal the dispatch primitive translates into DispatchError. Raised here
// so the provider never throws a raw error string into the engine. The code
// keeps the legacy `OPENCODE_BIN_NOT_FOUND` spelling so the contract's
// refusal codes are unchanged by the migration (dispatch.test.ts pins them).
export class WorkerBinaryNotFound extends Error {
  readonly code = "OPENCODE_BIN_NOT_FOUND";
  constructor(reason: string) {
    super(reason);
    this.name = "WorkerBinaryNotFound";
  }
}

function resolveFromEnv(env: NodeJS.ProcessEnv | undefined): string | null {
  const value = env !== undefined ? env["OPENCODE_BIN"] : process.env["OPENCODE_BIN"];
  if (typeof value !== "string" || value.trim().length === 0) return null;
  return value.trim();
}

export const localProvider: AgentProvider = {
  name: PROVIDER_NAME,
  resolveBinary(args: { env?: NodeJS.ProcessEnv }): string {
    const fromEnv = resolveFromEnv(args.env);
    if (fromEnv !== null) return fromEnv;
    throw new WorkerBinaryNotFound(
      "no worker binary configured: set OPENCODE_BIN (legacy test-seam name; " +
        "a future ticket renames it) or dispatch through a LangGraph subgraph " +
        "carrier once the role is migrated",
    );
  },
  spawn(args: ProviderSpawnArgs): ProviderSpawnResult {
    const command = this.resolveBinary({ env: args.env });
    const prompt = args.prompt;

    if (prompt.length > PROMPT_FILE_THRESHOLD) {
      const tmpFile = `/tmp/.dsf-local-prompt-${randomUUID()}.txt`;
      writeFileSync(tmpFile, prompt, "utf8");
      return {
        command,
        args: [RUN_SUBCOMMAND, AGENT_FLAG, `dsf-${args.role}`, `@${tmpFile}`],
        tempFiles: [tmpFile],
      };
    }

    return {
      command,
      args: [RUN_SUBCOMMAND, AGENT_FLAG, `dsf-${args.role}`, prompt],
    };
  },
};

_registerDefaultRoles(localProvider);

export default localProvider;