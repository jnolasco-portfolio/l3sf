import { lstat, readFile, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";

export async function readAgentsMdContent(
  toplevel: string,
): Promise<string | null> {
  try {
    return await readFile(join(toplevel, "AGENTS.md"), "utf8");
  } catch {
    return null;
  }
}

export async function readIssueTrackerMdContent(
  toplevel: string,
): Promise<string | null> {
  try {
    return await readFile(
      join(toplevel, "docs", "agents", "issue-tracker.md"),
      "utf8",
    );
  } catch {
    return null;
  }
}

export function expectedOrchestratorFilePath(toplevel: string): string {
  return resolve(join(toplevel, "agents", "dsf-orchestrator.md"));
}

export async function isSelfHostingViaSymlink(
  toplevel: string,
): Promise<boolean> {
  const symlinkPath = join(
    toplevel,
    ".opencode",
    "agents",
    "dsf-orchestrator.md",
  );
  try {
    const stats = await lstat(symlinkPath);
    if (!stats.isSymbolicLink()) {
      return false;
    }
    const resolved = await realpath(symlinkPath);
    return resolve(resolved) === expectedOrchestratorFilePath(toplevel);
  } catch {
    return false;
  }
}
