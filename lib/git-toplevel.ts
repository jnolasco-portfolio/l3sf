import { execFileSync } from "node:child_process";

export function resolveGitToplevel(cwd: string): string | null {
  try {
    const out = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out.trim();
  } catch {
    return null;
  }
}

// Like resolveGitToplevel, but calls `git init` when no repo exists yet.
// Returns the resolved toplevel in both cases. Used only by `l3sf setup` so
// the first bootstrap step is seamless — callers must still run `git add`
// / `git commit` before other verbs will accept the target.
export function ensureGitToplevel(cwd: string): string | null {
  const existing = resolveGitToplevel(cwd);
  if (existing !== null) return existing;
  try {
    execFileSync("git", ["init", "-q"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null;
  }
  return resolveGitToplevel(cwd);
}