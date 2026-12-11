#!/usr/bin/env node
import { route } from "../lib/engine/router.ts";
import { loadDotenv } from "../lib/boot/dotenv.ts";
import { resolveGitToplevel } from "../lib/git-toplevel.ts";

function loadEnvEarly(): void {
  // The router resolves --repo=<path> to the git toplevel before any
  // verb runs. We mirror that resolution here so the dotenv loader
  // looks for `.env` in the same place the engine reads
  // `l3sf.config.json` from. When the user is running from inside a
  // git worktree (the common case), this picks up
  // `<worktree-toplevel>/.env` without any flags.
  //
  // --repo=/non-git/path is handled by the router later (refuses with
  // not_in_git_repo). The dotenv loader is best-effort: it does not
  // refuse on a missing `.env`; it just leaves process.env untouched.
  const explicitRepo = parseExplicitRepo(process.argv.slice(2));
  const toplevel = resolveGitToplevel(explicitRepo ?? process.cwd());
  loadDotenv({ toplevel });
}

// Minimal `--repo=<path>` argv parser. Mirrors the router's flag
// handling so the dotenv loader uses the same path the router will.
// Returns the raw path string, or null when --repo is absent.
function parseExplicitRepo(argv: readonly string[]): string | null {
  for (const token of argv) {
    if (token.startsWith("--repo=")) {
      const value = token.slice("--repo=".length);
      return value.length > 0 ? value : null;
    }
    if (token === "--cwd=" || token.startsWith("--cwd=")) {
      // Legacy alias (T08). Honour it so the dotenv path matches the
      // router's resolved repo.
      const value = token.slice("--cwd=".length);
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

loadEnvEarly();

async function main(): Promise<void> {
  const exitCode = await route(process.argv.slice(2));
  process.exit(exitCode);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`L3SF crashed: ${message}\n`);
  if (err instanceof Error && err.stack !== undefined) {
    process.stderr.write(err.stack + "\n");
  }
  process.exit(2);
});
