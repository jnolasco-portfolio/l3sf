// Per-session DSF skill registration. Writes `<DSF_HOME>/.opencode/opencode.json`
// with a `skills: [ "<DSF_HOME>/skills" ]` array so opencode surfaces the DSF
// skill set whenever `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode` is in scope
// (which `dsf tui` and `dsf setup` both set). The file is no-op when its
// content already matches; we re-write only when the resolved DSF_HOME changed
// since the last call.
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
import { existsSync, readFileSync, writeFileSync } from "node:fs";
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