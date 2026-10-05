// Per-session DSF skill registration. Writes `<DSF_HOME>/.opencode/opencode.json`
// with a `skills: [ "<DSF_HOME>/skills" ]` array so opencode surfaces the DSF
// skill set whenever `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode` is in scope
// (which `dsf tui` and `dsf setup` both set). The file is no-op when its
// content already matches; we re-write only when the resolved DSF_HOME changed
// since the last call.
//
// The per-target variant (`ensureTargetSkillRegistration`) writes the same
// shape into `<target>/.opencode/opencode.json` so the long-running opencode
// service picks up DSF skills from its cwd-relative config walk in a target
// repo. `dsf setup` and `dsf tui` both call it; setup also appends the file
// to the target's `.gitignore` so the absolute `$DSF_HOME` path is not
// committed.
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

export interface OpencodeSkillConfig {
  readonly $schema: string;
  readonly skills: readonly string[];
}

const SCHEMA_URL = "https://opencode.ai/config.json";

/**
 * Write `<DSF_HOME>/.opencode/opencode.json` if its `skills` array does not
 * already point at `<DSF_HOME>/skills`. Idempotent on hot paths.
 *
 * @returns `true` when the file was written (or rewritten), `false` when the
 *          existing content already satisfies the runtime invariant.
 */
export function ensureDsfSkillRegistration(dsfHome: string): boolean {
  const target = join(dsfHome, ".opencode", "opencode.json");
  const desiredSkills = `${dsfHome}/skills`;
  if (existsSync(target)) {
    try {
      const parsed = JSON.parse(readFileSync(target, "utf8")) as Partial<OpencodeSkillConfig>;
      if (
        Array.isArray(parsed.skills) &&
        parsed.skills.length === 1 &&
        parsed.skills[0] === desiredSkills
      ) {
        return false;
      }
    } catch {
      // Fall through and rewrite — a malformed file is worse than a missing
      // one because opencode will fail to parse it.
    }
  }
  const payload: OpencodeSkillConfig = {
    $schema: SCHEMA_URL,
    skills: [desiredSkills],
  };
  writeFileSync(target, JSON.stringify(payload, null, 2));
  return true;
}

/**
 * Write `<targetPath>/.opencode/opencode.json` if its `skills` array does not
 * already point at `<DSF_HOME>/skills`. Mirrors `ensureDsfSkillRegistration`:
 * idempotent on hot paths; malformed JSON falls through to a rewrite;
 * `mkdir({ recursive: true })` is safe when `.opencode/` already exists.
 *
 * The function preserves unrelated keys (`mcp`, `model`, `provider`, etc.) by
 * parsing the existing file, replacing only the `skills` array, and writing
 * the result back. From the target repo's perspective, opencode's
 * cwd-relative config walk picks up this file on the next watcher tick.
 *
 * @returns `true` when the file was written (or rewritten), `false` when the
 *          existing content already satisfies the runtime invariant.
 */
export function ensureTargetSkillRegistration(dsfHome: string, targetPath: string): boolean {
  const opencodeDir = join(targetPath, ".opencode");
  const target = join(opencodeDir, "opencode.json");
  const desiredSkills = `${dsfHome}/skills`;
  // mkdirSync with recursive:true is a no-op when the directory already exists
  // (NFR-3). A pre-existing file at .opencode/ path makes mkdirSync throw
  // EEXIST, which we propagate — a .opencode/ collision is a real error.
  mkdirSync(opencodeDir, { recursive: true });
  if (existsSync(target)) {
    try {
      const parsed = JSON.parse(readFileSync(target, "utf8")) as Record<string, unknown>;
      const skills = parsed["skills"];
      if (
        Array.isArray(skills) &&
        skills.length === 1 &&
        skills[0] === desiredSkills
      ) {
        return false;
      }
      // Replace only the `skills` key; preserve everything else (mcp, model,
      // provider, theme, etc.). FR-3 / AC-3.
      parsed["skills"] = [desiredSkills];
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
  };
  writeFileSync(target, JSON.stringify(payload, null, 2));
  return true;
}