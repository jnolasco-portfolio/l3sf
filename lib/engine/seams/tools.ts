// The agent-visible tool surface (spec ID #16, #18; ticket 03). Every tool is
// a `{ description, inputSchema, execute }` triple, named from the canonical
// list the spec pins. The catalog here is **contract-only**: each execute is a
// typed stub that throws `ToolNotWiredError` — the Workspace-backed bodies
// land with the per-role subgraph migrations (tickets 04-10). Nothing in the
// runtime calls these tools yet; `bindTools` exists so every role subgraph can
// wrap its declared subset with the Vercel AI SDK `tool()` helper uniformly.
import { tool, type Tool } from "ai";
import { z } from "zod";

import { allowAllGate, guard, type PolicyGate } from "./policy-gate.ts";

// Canonical tool names (spec ID #16). The per-role `RoleTooling` lists a
// subset; `bindTools` wraps each declared name from the catalog.
export const TOOL_NAMES = [
  "read_file",
  "search_files",
  "search_content",
  "apply_patch",
  "run_tests",
  "run_typecheck",
  "inspect_git_diff",
  "create_commit",
  "list_artifacts",
  "read_artifact",
  "skill_run",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

// The spec's tool triple (ID #6), plus a `name` so the catalog is keyed.
// `execute` is deliberately workspace-free here: the real implementations
// (tickets 04-10) close over a `Workspace`/`Repository`/`SkillRegistry`.
export interface ToolDefinition {
  name: ToolName;
  description: string;
  inputSchema: z.ZodTypeAny;
  execute: (input: unknown) => Promise<unknown> | unknown;
}

// Thrown by the contract-only stubs. The migration tickets replace the stubs
// with workspace-backed executes; catching this class lets tests (and the
// repair loop) distinguish "tool not migrated yet" from a real tool error.
export class ToolNotWiredError extends Error {
  readonly toolName: ToolName;
  constructor(toolName: ToolName) {
    super(
      `tool '${toolName}' is not wired yet: its Workspace-backed implementation ` +
        `lands with the per-role subgraph migrations (tickets 04-10)`,
    );
    this.name = "ToolNotWiredError";
    this.toolName = toolName;
  }
}

function notWired(toolName: ToolName): (input: unknown) => never {
  return () => {
    throw new ToolNotWiredError(toolName);
  };
}

// The single source of truth the subgraphs bind from. Input schemas are the
// typed contract the model must fill; the `execute` stubs keep every binding
// honest until the migration tickets wire real bodies.
export const TOOL_CATALOG: Readonly<Record<ToolName, ToolDefinition>> = {
  read_file: {
    name: "read_file",
    description: "Read a file from the workspace (relative path).",
    inputSchema: z.object({ path: z.string().min(1) }),
    execute: notWired("read_file"),
  },
  search_files: {
    name: "search_files",
    description: "Glob for file paths matching a pattern, rooted at the workspace.",
    inputSchema: z.object({
      pattern: z.string().min(1),
      path: z.string().optional(),
    }),
    execute: notWired("search_files"),
  },
  search_content: {
    name: "search_content",
    description: "Search file contents for a regex query, optionally scoped to a path.",
    inputSchema: z.object({
      query: z.string().min(1),
      path: z.string().optional(),
    }),
    execute: notWired("search_content"),
  },
  apply_patch: {
    name: "apply_patch",
    description: "Apply an exact-match patch (add/edit/delete hunks) to one file.",
    inputSchema: z.object({
      path: z.string().min(1),
      patch: z.string().min(1),
    }),
    execute: notWired("apply_patch"),
  },
  run_tests: {
    name: "run_tests",
    description: "Run the repository's test command (opt-in to a specific command).",
    inputSchema: z.object({ command: z.string().optional() }),
    execute: notWired("run_tests"),
  },
  run_typecheck: {
    name: "run_typecheck",
    description: "Run the repository's typecheck command.",
    inputSchema: z.object({}),
    execute: notWired("run_typecheck"),
  },
  inspect_git_diff: {
    name: "inspect_git_diff",
    description: "Show the git diff between two refs (defaults base to HEAD).",
    inputSchema: z.object({
      base: z.string().optional(),
      head: z.string().optional(),
    }),
    execute: notWired("inspect_git_diff"),
  },
  create_commit: {
    name: "create_commit",
    description: "Create a git commit with the given message (stages nothing by default).",
    inputSchema: z.object({ message: z.string().min(1) }),
    execute: notWired("create_commit"),
  },
  list_artifacts: {
    name: "list_artifacts",
    description: "List the output artifacts recorded for a ticket (all when omitted).",
    inputSchema: z.object({ ticket_id: z.string().optional() }),
    execute: notWired("list_artifacts"),
  },
  read_artifact: {
    name: "read_artifact",
    description: "Read an output artifact by its artifact id.",
    inputSchema: z.object({ artifact_id: z.string().min(1) }),
    execute: notWired("read_artifact"),
  },
  skill_run: {
    name: "skill_run",
    description: "Run a registered skill (lib/engine/seams/skill-registry.ts) by name with its typed input.",
    inputSchema: z.object({
      name: z.string().min(1),
      input: z.record(z.string(), z.unknown()).optional(),
    }),
    execute: notWired("skill_run"),
  },
};

// Wraps a role's declared tool subset with the Vercel AI SDK `tool()` helper,
// keyed by tool name, so per-role subgraphs bind a uniform `ToolSet`:
// `bindTools(RoleTooling.tools)`. Every wrapped execute is guarded by the
// policy gate (ticket 12): a denied call throws `PolicyDeniedError` before the
// underlying execute runs, surfacing as a recoverable tool error in the
// subgraph's tool-loop. Defaults to `allowAllGate` (the pre-ticket-12 tool
// surface) so existing bindings are unchanged until a gate is configured.
export function bindTools(
  declared: readonly ToolName[],
  gate: PolicyGate = allowAllGate,
): Record<string, Tool> {
  const bound: Record<string, Tool> = {};
  for (const name of declared) {
    const definition = TOOL_CATALOG[name];
    if (definition === undefined) {
      throw new Error(`bindTools: no tool registered for '${name}'`);
    }
    const execute = guard(gate, definition);
    bound[name] = tool({
      description: definition.description,
      inputSchema: definition.inputSchema,
      execute: (input) => execute(input),
    });
  }
  return bound;
}