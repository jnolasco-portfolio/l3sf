// The role prompt files, and how a prompt is rendered for a dispatch.
//
// This module exists so the MCP bridge can render a role's prompt without
// importing `lib/engine/dispatch.ts`. The bridge is a separate process that
// the opencode harness spawns; dispatch.ts pulls in LangGraph and the `ai`
// package, and the bridge has no business carrying them.
//
// The native path and the carrier read the same files through this module, so
// a role's prompt is the same text on both carriers.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";

const ROLE_PROMPT_FILENAME = (role: string): string => `l3sf-${role}.md`;

// The bundled role prompts live in the engine at
// `lib/engine/langgraph/prompts/` — the only canonical location after the
// opencode-era `agents/` + `.opencode/agents/` layouts were retired.
const ROLE_PROMPT_SEARCH_DIRS = ["lib/engine/langgraph/prompts"] as const;

// The role prompt lookup walks up from `L3SF_HOME` (the resolved install root)
// looking for the first directory that contains a `package.json` — the
// "package root" that ships the bundled role prompts. The search dirs are
// then resolved relative to that root, so a dispatch with a `--cwd` outside
// the install still resolves the bundled prompts.
export function findPackageRoot(l3sfHome: string): string {
  let dir = resolvePath(l3sfHome);
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(resolvePath(dir, "package.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return resolvePath(l3sfHome);
}

/** The bundled prompt file for a role, or `null` when it cannot be found. */
export function readRolePrompt(
  role: string,
  cwd: string | undefined,
  l3sfHome: string,
): string | null {
  const workerCwd = cwd ?? process.cwd();
  const packageRoot = findPackageRoot(l3sfHome);
  const searchRoots = [
    ...ROLE_PROMPT_SEARCH_DIRS.map((d) => resolvePath(l3sfHome, d)),
    ...ROLE_PROMPT_SEARCH_DIRS.map((d) => resolvePath(workerCwd, d)),
    ...ROLE_PROMPT_SEARCH_DIRS.map((d) => resolvePath(packageRoot, d)),
  ];
  for (const root of searchRoots) {
    const candidate = resolvePath(root, ROLE_PROMPT_FILENAME(role));
    try {
      return readFileSync(candidate, "utf8");
    } catch {
      // try the next root
    }
  }
  return null;
}
