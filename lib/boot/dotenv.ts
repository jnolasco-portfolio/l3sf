// Minimal `.env` loader for the L3SF CLI (ticket 25 follow-up). The
// engine reads provider credentials from `process.env` (L3SF_MODEL,
// L3SF_OPENAI_BASE_URL, L3SF_OPENAI_API_KEY, ANTHROPIC_API_KEY) at
// `getModel()` time. `bin/l3sf.ts` historically expected the user to
// `source .env` in the parent shell, which is easy to forget and
// produces a confusing `SPAWN_FAILED` refusal with no hint about
// the missing env. This loader reads the `.env` file at the resolved
// repo (the same path the engine resolves for `l3sf.config.json` and
// the per-target docs surface) and applies the entries to
// `process.env` ONLY when the existing value is empty — already-set
// values (from the parent shell) win, so a CI runner with explicit
// env still overrides.
//
// Format: the standard `# comment`, `KEY=value`, and blank-line
// semantics. No variable expansion, no multi-line values, no
// quoting beyond stripping a single leading/trailing quote char. This
// is intentionally not a full dotenv implementation — the goal is
// "the obvious thing works when the user followed the README", not
// "every dotenv edge case is handled". Edge cases (e.g. values with
// embedded `=`) are not common in provider credentials.
//
// Path resolution: the router resolves `--repo=<path>` to the git
// toplevel. The loader reads `.env` from that toplevel. If `--repo`
// is omitted, it falls back to `process.cwd()`. The loader is a
// no-op when neither file exists.
//
// The loader is also a no-op when the file exists but every key is
// already set in `process.env`. This keeps CI / cron scripts that
// set credentials explicitly from being silently overwritten by a
// stale `.env` left over from an interactive session.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve as resolvePath } from "node:path";

import { resolveGitToplevel } from "../git-toplevel.ts";

export interface DotenvLoadResult {
  // Whether a `.env` file was found and read.
  readonly loaded: boolean;
  // Path to the file the loader found, or null when no file exists.
  readonly path: string | null;
  // Keys the loader actually wrote to process.env (i.e. that were
  // empty in the ambient env and present in the file). Useful for
  // the help banner and for the test suite to assert behaviour.
  readonly appliedKeys: readonly string[];
}

export function loadDotenv(args: {
  cwd?: string;
  // Path to the resolved git-toplevel, when known. When omitted, the
  // loader calls `resolveGitToplevel(cwd ?? process.cwd())` itself.
  // Pass it in when the caller has already resolved the toplevel (the
  // router does); skip otherwise.
  toplevel?: string | null;
}): DotenvLoadResult {
  const baseDir = args.toplevel ?? resolveGitToplevel(args.cwd ?? process.cwd());
  if (baseDir === null) {
    return { loaded: false, path: null, appliedKeys: [] };
  }
  const envPath = join(baseDir, ".env");
  if (!existsSync(envPath)) {
    return { loaded: false, path: null, appliedKeys: [] };
  }
  return applyDotenvFile(envPath);
}

function applyDotenvFile(envPath: string): DotenvLoadResult {
  const text = readFileSync(envPath, "utf8");
  const lines = text.split(/\r?\n/);
  const appliedKeys: string[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    if (line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1);
    // Strip a single leading/trailing matching quote character. The
    // loader is not a full shell parser; nested / escaped quotes
    // pass through verbatim.
    if (value.length >= 2) {
      const first = value.charAt(0);
      const last = value.charAt(value.length - 1);
      if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
        value = value.slice(1, -1);
      }
    }
    // Already-set values win. A CI / cron script that exports
    // L3SF_OPENAI_API_KEY explicitly should not be silently
    // overwritten by a stale `.env` from a prior interactive run.
    if (process.env[key] !== undefined && process.env[key] !== "") {
      continue;
    }
    process.env[key] = value;
    appliedKeys.push(key);
  }
  return { loaded: true, path: resolvePath(envPath), appliedKeys };
}
