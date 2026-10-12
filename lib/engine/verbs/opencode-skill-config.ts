// Per-session DSF skill + MCP registration. Writes
// `<DSF_HOME>/.opencode/opencode.json` with a `skills: [ "<DSF_HOME>/skills" ]`
// array so opencode surfaces the DSF skill set whenever
// `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode` is in scope (which `dsf tui` and
// `dsf setup` both set). The same file also registers the partial read-only
// MCP bridge (`bin/dsf-mcp.ts`, ticket 03) under `mcp.dsf` so off-Engine
// harness invocations see the read-only tool subset (`read_file`,
// `search_files`, `search_content`, `context7_query`, `web_search`,
// `list_artifacts`, `read_artifact`) without re-hosting the engine's
// `skill_run` / envelope path. The file is no-op when its content already
// matches; we re-write only when the resolved DSF_HOME changed since the
// last call.
//
// The per-target variant (`ensureTargetSkillRegistration`) writes the same
// shape into `<target>/.opencode/opencode.json` so the long-running opencode
// service picks up DSF skills and the MCP bridge from its cwd-relative
// config walk in a target repo. `dsf setup` and `dsf tui` both call it;
// setup also appends the file to the target's `.gitignore` so the absolute
// `$DSF_HOME` path is not committed.
//
// Why a file and not `OPENCODE_CONFIG_CONTENT`?
//
// Empirically (opencode v2.0.22), `OPENCODE_CONFIG_CONTENT` does not propagate
// from the `dsf tui` process to the long-running opencode background service
// it spawns/connects to: the service captures its env once at startup and the
// env-var round-trip is silently dropped on the subsequent connection.
// Writing a real file under `<DSF_HOME>/.opencode/` does work: opencode reads
// `opencode.json` whenever it scans that directory, and the harness's
// background service re-scans on every watcher tick. From a target repo
// without `dsf tui`, the file is never loaded because `OPENCODE_CONFIG_DIR`
// is not set — keeping DSF skills session-local.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { MCP_SERVER_NAME } from "../../mcp/server.ts";

export interface OpencodeSkillConfig {
  readonly $schema: string;
  readonly skills: readonly string[];
  readonly mcp?: Readonly<Record<string, McpServerEntry>>;
}

// The shape opencode expects for a local MCP server (the standard
// `mcp.<name>.type="local"` form). `command` is an argv array; `env` and
// `cwd` are optional. We always pass the absolute `tsx` + bin path so the
// subprocess resolves the entry point regardless of the harness's cwd.
export interface McpServerEntry {
  readonly type: "local";
  readonly command: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly cwd?: string;
}

const SCHEMA_URL = "https://opencode.ai/config.json";

// The argv to launch the partial read-only MCP bridge. Pinned to
// `tsx <DSF_HOME>/bin/dsf-mcp.ts` because the project runs uncompiled
// (tsconfig `noEmit: true`); a future build step would swap this for
// `["node", "<DSF_HOME>/bin/dsf-mcp.js"]`. The `tsx` binary path is
// resolved against `<DSF_HOME>/node_modules/.bin/tsx` (an absolute
// path) so `ChildProcess.spawn` does not depend on the harness's
// `PATH` — without this, the subprocess fails with
// `NotFound: ChildProcess.spawn (tsx ...)` because `tsx` is a
// devDependency and is not on `PATH` for non-npm-script invocations.
function defaultMcpEntry(dsfHome: string): McpServerEntry {
  return {
    type: "local",
    command: [
      join(dsfHome, "node_modules", ".bin", "tsx"),
      join(dsfHome, "bin", "dsf-mcp.ts"),
    ],
  };
}

// Test seam: override the MCP entry (used by tests that pin a specific
// argv). Production callers leave it undefined.
let mcpEntryOverride: ((dsfHome: string) => McpServerEntry) | undefined;
export function _setMcpEntryOverrideForTests(
  override: ((dsfHome: string) => McpServerEntry) | undefined,
): void {
  mcpEntryOverride = override;
}
function resolveMcpEntry(dsfHome: string): McpServerEntry {
  return mcpEntryOverride !== undefined ? mcpEntryOverride(dsfHome) : defaultMcpEntry(dsfHome);
}

// True when the existing `mcp` map already has a `dsf` entry equal to the
// desired entry. Used to no-op on hot paths.
function mcpEntryMatches(existing: unknown, desired: McpServerEntry): boolean {
  if (existing === null || typeof existing !== "object") return false;
  const record = existing as Record<string, unknown>;
  if (record["type"] !== desired.type) return false;
  const command = record["command"];
  if (!Array.isArray(command)) return false;
  if (command.length !== desired.command.length) return false;
  for (let i = 0; i < command.length; i += 1) {
    if (command[i] !== desired.command[i]) return false;
  }
  return true;
}

/**
 * Write `<DSF_HOME>/.opencode/opencode.json` if its `skills` array or
 * `mcp.<serverName>` entry does not already satisfy the runtime invariant.
 * Idempotent on hot paths.
 *
 * @returns `true` when the file was written (or rewritten), `false` when the
 *          existing content already satisfies the runtime invariant.
 */
export function ensureDsfSkillRegistration(dsfHome: string): boolean {
  const target = join(dsfHome, ".opencode", "opencode.json");
  const desiredSkills = `${dsfHome}/skills`;
  const desiredMcp = resolveMcpEntry(dsfHome);
  if (existsSync(target)) {
    try {
      const parsed = JSON.parse(readFileSync(target, "utf8")) as Record<string, unknown>;
      const skills = parsed["skills"];
      const mcp = parsed["mcp"];
      const mcpRecord =
        mcp !== undefined && mcp !== null && typeof mcp === "object"
          ? (mcp as Record<string, unknown>)
          : undefined;
      const skillsMatch =
        Array.isArray(skills) &&
        skills.length === 1 &&
        skills[0] === desiredSkills;
      const mcpMatch =
        mcpRecord !== undefined && mcpEntryMatches(mcpRecord[MCP_SERVER_NAME], desiredMcp);
      if (skillsMatch && mcpMatch) {
        return false;
      }
      // Replace only the keys we own; preserve everything else (model,
      // provider, theme, etc.) and preserve other `mcp.<name>` entries.
      parsed["skills"] = [desiredSkills];
      const nextMcp: Record<string, McpServerEntry> =
        mcpRecord !== undefined ? { ...(mcpRecord as Record<string, McpServerEntry>) } : {};
      nextMcp[MCP_SERVER_NAME] = desiredMcp;
      parsed["mcp"] = nextMcp;
      writeFileSync(target, JSON.stringify(parsed, null, 2));
      return true;
    } catch {
      // Fall through and rewrite — a malformed file is worse than a missing
      // one because opencode will fail to parse it.
    }
  }
  const payload: OpencodeSkillConfig = {
    $schema: SCHEMA_URL,
    skills: [desiredSkills],
    mcp: { [MCP_SERVER_NAME]: desiredMcp },
  };
  writeFileSync(target, JSON.stringify(payload, null, 2));
  return true;
}

/**
 * Write `<targetPath>/.opencode/opencode.json` if its `skills` array or
 * `mcp.<serverName>` entry does not already satisfy the runtime invariant.
 * Mirrors `ensureDsfSkillRegistration`: idempotent on hot paths; malformed
 * JSON falls through to a rewrite; `mkdir({ recursive: true })` is safe
 * when `.opencode/` already exists.
 *
 * The function preserves unrelated keys (`mcp`, `model`, `provider`, etc.) by
 * parsing the existing file, replacing only the `skills` array and the
 * `mcp.<serverName>` entry, and writing the result back. From the target
 * repo's perspective, opencode's cwd-relative config walk picks up this file
 * on the next watcher tick.
 *
 * @returns `true` when the file was written (or rewritten), `false` when the
 *          existing content already satisfies the runtime invariant.
 */
export function ensureTargetSkillRegistration(dsfHome: string, targetPath: string): boolean {
  const opencodeDir = join(targetPath, ".opencode");
  const target = join(opencodeDir, "opencode.json");
  const desiredSkills = `${dsfHome}/skills`;
  const desiredMcp = resolveMcpEntry(dsfHome);
  // mkdirSync with recursive:true is a no-op when the directory already exists
  // (NFR-3). A pre-existing file at .opencode/ path makes mkdirSync throw
  // EEXIST, which we propagate — a .opencode/ collision is a real error.
  mkdirSync(opencodeDir, { recursive: true });
  if (existsSync(target)) {
    try {
      const parsed = JSON.parse(readFileSync(target, "utf8")) as Record<string, unknown>;
      const skills = parsed["skills"];
      const mcp = parsed["mcp"];
      const mcpRecord =
        mcp !== undefined && mcp !== null && typeof mcp === "object"
          ? (mcp as Record<string, unknown>)
          : undefined;
      const skillsMatch =
        Array.isArray(skills) &&
        skills.length === 1 &&
        skills[0] === desiredSkills;
      const mcpMatch =
        mcpRecord !== undefined && mcpEntryMatches(mcpRecord[MCP_SERVER_NAME], desiredMcp);
      if (skillsMatch && mcpMatch) {
        return false;
      }
      // Replace only the keys we own; preserve everything else (model,
      // provider, theme, etc.) and preserve other `mcp.<name>` entries.
      parsed["skills"] = [desiredSkills];
      const nextMcp: Record<string, McpServerEntry> =
        mcpRecord !== undefined ? { ...(mcpRecord as Record<string, McpServerEntry>) } : {};
      nextMcp[MCP_SERVER_NAME] = desiredMcp;
      parsed["mcp"] = nextMcp;
      writeFileSync(target, JSON.stringify(parsed, null, 2));
      return true;
    } catch {
      // Fall through and rewrite — a malformed file is worse than a missing
      // one because opencode will fail to parse it (EER-2 / NFR-2).
    }
  }
  const payload: OpencodeSkillConfig = {
    $schema: SCHEMA_URL,
    skills: [desiredSkills],
    mcp: { [MCP_SERVER_NAME]: desiredMcp },
  };
  writeFileSync(target, JSON.stringify(payload, null, 2));
  return true;
}
