import { lstat, readFile } from "node:fs/promises";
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

// The retired Orchestrator prompt sits at `agents/.retired/dsf-orchestrator.md`
// only in the DSF source repo (spec ID #32; ticket 06). It doubles as the
// self-hosting marker: a project that carries it IS the DSF repo being
// developed, so DSF refuses to boot there. Downstream copies never trip it:
// per ADR-0001 the bundle's `agents/` folder is copied into the project's
// `.opencode/agents/`, so a copy's retired prompt (if the user carries the
// whole folder) lands at `.opencode/agents/.retired/dsf-orchestrator.md` — not
// at `<toplevel>/agents/.retired/`. The flip side is that a non-standard copy
// that plants the bundle's `agents/` folder at the project root (instead of
// `.opencode/agents/`) WILL trip the marker — those copies are already
// non-functional for `opencode run --agent dsf-<role>` agent discovery, so the
// refusal is a fair signal rather than a regression. Ticket 06 retired the
// `.opencode/agents/dsf-orchestrator.md` symlink that was the marker before,
// because the engine-inverted cut-over strips `.opencode/agents/` from the
// source repo entirely.
export function expectedRetiredOrchestratorFilePath(toplevel: string): string {
  return resolve(join(toplevel, "agents", ".retired", "dsf-orchestrator.md"));
}

export async function isSelfHostingViaRetiredAgent(
  toplevel: string,
): Promise<boolean> {
  try {
    const stats = await lstat(expectedRetiredOrchestratorFilePath(toplevel));
    return stats.isFile();
  } catch {
    return false;
  }
}
