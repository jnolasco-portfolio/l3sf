// OpenCode provider — the only AgentProvider in v1 (spec ID #11, #17, #18;
// ticket 02). Invokes `opencode run --agent dsf-<role> <rendered>` per
// dispatch. Resolution order for the binary: `OPENCODE_BIN` env var →
// `package.json` `dsf.opencodeBin` field → `which opencode` → throws a
// `DispatchError("OPENCODE_BIN_NOT_FOUND")`.
//
// The prompt is passed as a positional argument (`[message..]`), not via
// `--prompt <value>`: opencode 1.18.31 (and later) does not accept `--prompt`
// as a flag. The dispatch primitive appends `--auto` to the returned argv.
//
// The provider never resolves the prompt (the dispatch primitive owns prompt
// rendering) and never runs the subprocess (the dispatch primitive owns
// `spawn.run()`). Its only job is `spawn({ role, prompt }) → { command, args }`.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";

import { resolveDsfHome } from "../dsf-home.ts";
import {
  type AgentProvider,
  type ProviderSpawnArgs,
  type ProviderSpawnResult,
  _registerDefaultRoles,
} from "./types.ts";

const PROVIDER_NAME = "opencode";
const AGENT_FLAG = "--agent";
const RUN_SUBCOMMAND = "run";

// Threshold in characters: prompts longer than this are written to a temp file
// and passed via `@<path>` syntax because opencode's Go argument parser drops
// or hangs on long positional arguments (> ~200 chars).
const PROMPT_FILE_THRESHOLD = 200;

// Refusal the dispatch primitive translates into DispatchError. Raised here so
// the provider never throws a raw error string into the engine.
export class OpencodeBinaryNotFound extends Error {
  readonly code = "OPENCODE_BIN_NOT_FOUND";
  constructor(reason: string) {
    super(reason);
    this.name = "OpencodeBinaryNotFound";
  }
}

function resolveFromEnv(env: NodeJS.ProcessEnv | undefined): string | null {
  const value = env !== undefined ? env["OPENCODE_BIN"] : process.env["OPENCODE_BIN"];
  if (typeof value !== "string" || value.trim().length === 0) return null;
  return value.trim();
}

// The package.json lookup walks up from `DSF_HOME` (the resolved install
// root; T07) until it finds a `package.json` declaring `dsf.opencodeBin`. The
// walk is shallow (8 hops) and defensive against nested package.json files so
// a future monorepo layout still resolves. `DSF_HOME` is preferred over
// `process.cwd()` so the binary-resolution fallback doesn't depend on the
// engine's invocation directory.
function resolveFromPackageJson(): string | null {
  const dsfHome = resolveDsfHome().resolved;
  let dir = dsfHome;
  for (let i = 0; i < 8; i += 1) {
    const candidate = resolve(dir, "package.json");
    let content: string;
    try {
      content = readFileSync(candidate, "utf8");
    } catch {
      dir = dirname(dir);
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      return null;
    }
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "dsf" in parsed
    ) {
      const dsf = (parsed as Record<string, unknown>)["dsf"];
      if (typeof dsf === "object" && dsf !== null && "opencodeBin" in dsf) {
        const value = (dsf as Record<string, unknown>)["opencodeBin"];
        if (typeof value === "string" && value.trim().length > 0) {
          return value.trim();
        }
      }
    }
    dir = dirname(dir);
  }
  return null;
}

function resolveFromPath(): string | null {
  try {
    const out = execFileSync("which", ["opencode"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const value = out.trim();
    return value.length === 0 ? null : value;
  } catch {
    return null;
  }
}

export const opencodeProvider: AgentProvider = {
  name: PROVIDER_NAME,
  resolveBinary(args: { env?: NodeJS.ProcessEnv }): string {
    const fromEnv = resolveFromEnv(args.env);
    if (fromEnv !== null) return fromEnv;
    const fromPackage = resolveFromPackageJson();
    if (fromPackage !== null) return fromPackage;
    const fromPath = resolveFromPath();
    if (fromPath !== null) return fromPath;
    throw new OpencodeBinaryNotFound(
      "opencode binary not found: set OPENCODE_BIN, add dsf.opencodeBin to " +
        "package.json, or install opencode on PATH",
    );
  },
  spawn(args: ProviderSpawnArgs): ProviderSpawnResult {
    const command = this.resolveBinary({ env: args.env });
    const prompt = args.prompt;
    
    // Use @file syntax for long prompts — opencode's Go argument parser
    // drops or hangs on long positional arguments (> ~200 chars).
    if (prompt.length > PROMPT_FILE_THRESHOLD) {
      const tmpFile = `/tmp/.dsf-opencode-prompt-${randomUUID()}.txt`;
      writeFileSync(tmpFile, prompt, "utf8");
      return {
        command,
        args: [
          RUN_SUBCOMMAND,
          AGENT_FLAG,
          `dsf-${args.role}`,
          `@${tmpFile}`,
        ],
        tempFiles: [tmpFile],
      };
    }
    
    return {
      command,
      args: [
        RUN_SUBCOMMAND,
        AGENT_FLAG,
        `dsf-${args.role}`,
        prompt,
      ],
    };
  },
};

_registerDefaultRoles(opencodeProvider);

export default opencodeProvider;