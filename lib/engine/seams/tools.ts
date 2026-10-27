// --- the context7 and web-search tool results -----------------------------
//
// Both tools report failure as a value, not as a thrown error, so a role
// that calls one without a configured credential reads a typed reason and
// can degrade honestly. The seam's typed failure is mapped onto the
// matching `error` name; the credential never appears in the result.

/** The `context7_query` tool's result. */
export type Context7QueryResult =
  | { readonly ok: true; readonly library: Context7Library }
  | {
      readonly ok: false;
      readonly error:
        | "Context7Unauthenticated"
        | "Context7NotFound"
        | "Context7Unavailable"
        | "Context7Unparseable";
      readonly message: string;
      readonly library?: string;
      readonly excerpt?: string;
    };

/** The `web_search` tool's result. */
export type WebSearchToolResult =
  | { readonly ok: true; readonly results: BraveSearchResult[] }
  | {
      readonly ok: false;
      readonly error: "WebSearchUnauthenticated" | "WebSearchUnavailable";
      readonly message: string;
    };

function context7Failure(err: unknown): Context7QueryResult {
  if (err instanceof Context7UnauthenticatedError) {
    return { ok: false, error: "Context7Unauthenticated", message: err.message };
  }
  if (err instanceof Context7NotFoundError) {
    return {
      ok: false,
      error: "Context7NotFound",
      message: err.message,
      library: err.library,
    };
  }
  if (err instanceof Context7UnparseableError) {
    return {
      ok: false,
      error: "Context7Unparseable",
      message: err.message,
      excerpt: err.excerpt,
    };
  }
  if (err instanceof Context7UnavailableError) {
    return { ok: false, error: "Context7Unavailable", message: err.message };
  }
  if (err instanceof Context7Error) {
    return {
      ok: false,
      error: "Context7Unavailable",
      message: err.message,
    };
  }
  return {
    ok: false,
    error: "Context7Unavailable",
    message: err instanceof Error ? err.message : String(err),
  };
}

function webSearchFailure(err: unknown): WebSearchToolResult {
  if (err instanceof BraveSearchUnauthenticatedError) {
    return { ok: false, error: "WebSearchUnauthenticated", message: err.message };
  }
  if (err instanceof BraveSearchUnavailableError) {
    return { ok: false, error: "WebSearchUnavailable", message: err.message };
  }
  if (err instanceof BraveSearchError) {
    return { ok: false, error: "WebSearchUnavailable", message: err.message };
  }
  return {
    ok: false,
    error: "WebSearchUnavailable",
    message: err instanceof Error ? err.message : String(err),
  };
}

// The agent-visible tool surface (spec ID #16, #18; ticket 03). Every tool is
// a `{ description, inputSchema, execute }` triple, named from the canonical
// list the spec pins. The catalog's *contract* — names, descriptions, input
// schemas — lives here; `execute` starts as a typed stub that throws
// `ToolNotWiredError` so a binding cannot silently pretend to work.
//
// Wiring: `wiredToolCatalog(deps)` / `wiredTools(declared, deps, gate)` close
// each execute over the seam instances the dispatch primitive constructs per
// call — a `Workspace` (Local or Worktree, ticket 12), an `ArtifactStore`
// (LocalArtifactStore at `<DSF_HOME>/.artifacts/`), and the `SkillRegistry`
// (`skill_run` composes skills; their `execute` bodies are the role-subgraph
// adapters installed by `lib/engine/langgraph/skill-executors.ts`). Roles
// without a `ToolDeps` (tests, subgraph-only callers) keep the contract stubs
// via `bindTools`.
//
// This seam's one deliberate SDK import is the `tool()` wrapper (bottom of
// this file): the tool surface is defined by the shape the SDK's ToolLoopAgent
// consumes (spec Implementation Decision 6), so `bindTools`/`wiredTools` adapt
// the framework-free triples above into the SDK's `Tool` objects. The
// catalog itself stays SDK-free.
import { randomUUID } from "node:crypto";

import { tool, type Tool } from "ai";
import { z } from "zod";

import { canonicalTicketId, type AuditEvent } from "../../audit-log.ts";
import { globMatch } from "../../glob.ts";
import { appendAuditEventToTicketLocked } from "../../ticket-file.ts";

import { allowAllGate, guard, type PolicyGate } from "./policy-gate.ts";
import type { ArtifactStore } from "./artifact-store.ts";
import type { Skill } from "./skill.ts";
import type { TodoStore } from "./todo-store.ts";
import type { Workspace } from "./workspace.ts";
import {
  Context7Error,
  Context7NotFoundError,
  Context7UnauthenticatedError,
  Context7UnparseableError,
  Context7UnavailableError,
  createContext7Client,
  type Context7Client,
  type Context7Library,
} from "./context7.ts";
import {
  BraveSearchError,
  BraveSearchUnauthenticatedError,
  BraveSearchUnavailableError,
  createBraveSearchClient,
  type BraveSearchClient,
  type BraveSearchResult,
} from "./web-search.ts";

// Canonical tool names (spec ID #16, ADR-0017, ADR-0019). The per-role
// `RoleTooling` lists a subset; `bindTools`/`wiredTools` wrap each declared
// name from the catalog.
export const TOOL_NAMES = [
  "read_file",
  "search_files",
  "search_content",
  "apply_patch",
  "edit_file",
  "append_audit",
  "run_tests",
  "run_typecheck",
  "run_command",
  "inspect_git_diff",
  "git_status",
  "create_commit",
  "write_file",
  "list_artifacts",
  "read_artifact",
  "skill_run",
  "context7_query",
  "web_search",
  "write_todo",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

// The spec's tool triple (ID #6), plus a `name` so the catalog is keyed.
export interface ToolDefinition {
  name: ToolName;
  description: string;
  inputSchema: z.ZodTypeAny;
  execute: (input: unknown) => Promise<unknown> | unknown;
}

// The per-call seam instances a wired execute closes over (built by the
// dispatch primitive; spec ID #16, #18, #20-23). Without these there is no
// honest body to bind — `bindTools` stays contract-only.
export interface ToolDeps {
  readonly workspace: Workspace;
  readonly artifactStore: ArtifactStore;
  readonly skills: {
    loadSkill(name: string): Skill<unknown, unknown>;
  };
  // The in-memory task list backing the `write_todo` tool (ADR-0019). The
  // dispatch primitive constructs a fresh `TodoStore` per call so the list
  // lives only for the duration of one subgraph run.
  readonly todoStore: TodoStore;
  // The context7 client backing the `context7_query` tool (ADR-0017).
  // Optional so a test that builds a partial ToolDeps still gets a wired
  // tool; the default is the env-driven factory, which returns a client
  // whose calls raise `Context7UnauthenticatedError` when no credential is
  // configured. The tool turns that into a typed result, never a silent
  // all-null record.
  readonly context7Client?: Context7Client;
  // The Brave client backing the `web_search` tool (ADR-0017). Same
  // optionality and same default as the context7 client.
  readonly webSearchClient?: BraveSearchClient;
  // The absolute path of the ticket this dispatch is about. The
  // `append_audit` tool writes the role's note into that ticket's audit
  // trail through the engine's own writer. Null when the dispatch is not
  // about a ticket.
  readonly ticketPath?: string | null;
  // The dispatch's audit event-id generator. The `append_audit` tool uses
  // it so the role's rows share the dispatch's event-id sequence.
  readonly generateEventId?: () => string;
  // The role this dispatch is running as, recorded as the audit event's
  // actor.
  readonly actorId?: string | null;
}

// Thrown by the contract-only stubs. Tests (and the repair loop) can still
// distinguish "no ToolDeps supplied for this run" from a real tool error;
// production dispatches wire every declared tool and never hit this.
export class ToolNotWiredError extends Error {
  readonly toolName: ToolName;
  constructor(toolName: ToolName) {
    super(
      `tool '${toolName}' has no ToolDeps for this run: bind a wired catalog ` +
        `(wiredTools/wiredToolCatalog with a Workspace, ArtifactStore, and SkillRegistry) ` +
        `instead of the contract-only binding`,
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

// Rerun ticket 08: `run_tests` accepts an opt-in command string whose first
// token must be a test runner. Anything else — most importantly `git` — is
// refused before it reaches the workspace runner, so a role cannot mutate
// history (or spawn anything arbitrary) through a tool whose contract is
// "Run the repository's test command".
// The binaries `run_command` may execute.
//
// A floor UNDER the policy gate, not a replacement for it: a repository
// with no `policy` section gets the allow-all gate, so this list is the
// only control on what the role can run. The set is the test runners plus
// the scripting hosts the role has been reaching for through temporary
// files — `run_tests` already permits `node`, so this widens what the
// role can say, not what it can reach.
export const COMMAND_ALLOWLIST = [
  "node",
  "npm",
  "npx",
  "pnpm",
  "yarn",
  "vitest",
  "tsc",
  "python3",
] as const;

// The number of changed paths the `git_status` tool reports. The report is
// read by a role, not a machine: a tree with thousands of paths would cost
// thousands of context tokens for no decision. The paths git lists first are
// the tracked change set, which is what a role usually needs.
export const GIT_STATUS_PATH_LIMIT = 200;

export const TEST_RUNNER_ALLOWLIST = [
  "node",
  "npm",
  "npx",
  "pnpm",
  "yarn",
  "vitest",
  "tsc",
] as const;

/**
 * Thrown when a command's binary is outside the tool's own allowlist.
 *
 * A separate class from `ToolCommandRefusedError` because the message
 * differs: that one is about the test runner, and reusing it for a general
 * command runner made the refusal claim the tool "runs the repository's test
 * command only". A model that believed the refusal stopped using the tool
 * for anything but a bare test runner.
 */
export class ToolBinaryRefusedError extends Error {
  readonly toolName: ToolName;
  readonly firstToken: string;
  constructor(toolName: ToolName, firstToken: string, allowed: readonly string[]) {
    super(
      `tool '${toolName}' refused command: '${firstToken}' is not an allowed binary. ` +
        `This tool runs an allowlisted binary directly, with no shell. ` +
        `Allowed binaries: ${allowed.join(", ")}. ` +
        `Put the binary in \`command\` and each flag in \`args\` — ` +
        `{"command":"node","args":["--version"]}, not {"command":"node --version"}. ` +
        `Use one of those, or record the limitation instead.`,
    );
    this.name = "ToolBinaryRefusedError";
    this.toolName = toolName;
    this.firstToken = firstToken;
  }
}

export class ToolCommandRefusedError extends Error {
  readonly toolName: ToolName;
  readonly firstToken: string;
  constructor(tool: ToolName, firstToken: string, allowed: readonly string[]) {
    super(
      `tool '${tool}' refused command: first token '${firstToken}' is not a test runner. ` +
        `This tool runs the repository's test command only; allowed first tokens: ` +
        `${allowed.join(", ")}. Record the limitation in known_limitations instead ` +
        `of running git or shell commands through a test tool.`,
    );
    this.name = "ToolCommandRefusedError";
    this.toolName = tool;
    this.firstToken = firstToken;
  }
}

// The single source of truth the subgraphs bind from. Input schemas are the
// typed contract the model must fill; the `execute` stubs keep every binding
// honest until a `ToolDeps`-backed catalog is supplied for the run.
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
    description:
      "Apply an exact-match patch (add/edit/delete hunks) to one file. Use for files that already exist. For NEW files (paths that do not exist yet), use `write_file` instead — `git apply` cannot create files in a single step, so `apply_patch` will fail against a missing path.",
    inputSchema: z.object({
      path: z.string().min(1),
      patch: z.string().min(1),
    }),
    execute: notWired("apply_patch"),
  },
  write_file: {
    name: "write_file",
    description:
      "Create or overwrite a file in the workspace with the given UTF-8 content. Use for new files; use `apply_patch` for exact-match hunks against an existing file — a whole-file overwrite of an existing file destroys the merged work of earlier tickets. `apply_patch` cannot create files in a single step (git-apply semantics), so this tool closes that gap.",
    inputSchema: z.object({
      path: z.string().min(1),
      content: z.string(),
    }),
    execute: notWired("write_file"),
  },
  run_tests: {
    name: "run_tests",
    description: "Run the repository's test command (opt-in to a specific command).",
    inputSchema: z.object({ command: z.string().optional() }),
    execute: notWired("run_tests"),
  },
  append_audit: {
    name: "append_audit",
    description:
      "Record a note in this ticket's `## Audit` trail, through the engine's " +
      "own writer. Use it instead of editing the ticket file: the audit " +
      "block is structured, and a hand-written row can leave the ticket " +
      "unreadable for every later dispatch. The note is written before the " +
      "commit, so it cannot name the commit's SHA — the engine's own " +
      "transition event carries that.",
    inputSchema: z.object({ reason: z.string().min(1) }),
    execute: notWired("append_audit"),
  },
  edit_file: {
    name: "edit_file",
    description:
      "Replace an exact string in an existing file. Use it for a change to " +
      "one expression inside a file: `apply_patch` needs its hunk context " +
      "to match the file exactly, and `write_file` rewrites the whole file " +
      "from your memory of it. This changes one string and leaves everything " +
      "around it alone.",
    inputSchema: z.object({
      path: z.string().min(1),
      old_text: z.string().min(1),
      new_text: z.string(),
    }),
    execute: notWired("edit_file"),
  },
  run_command: {
    name: "run_command",
    description:
      "Run one allowlisted binary with a real argument list. `command` is a " +
      "single binary name from the allowlist (`node`, `npm`, `npx`, `pnpm`, " +
      "`yarn`, `vitest`, `tsc`, `python3`); every flag and argument goes in " +
      "`args`. A whole command line such as \"node --version\" is not a " +
      "binary and is refused. Use it when a " +
      "command needs an argument with a space, a quote, or a semicolon — " +
      "`run_tests` splits its command on whitespace, so a quoted argument " +
      "reaches the process with the quotes still on it, and the only way " +
      "around that is a script file on disk. The command is run directly, " +
      "not through a shell, so no argument is ever expanded or split — and " +
      "there is no shell to interpret a pipe, an `&&`, a `;` or a " +
      "redirection. Run separate commands in separate calls.",
    inputSchema: z.object({
      command: z.string().min(1),
      args: z.array(z.string()).optional(),
    }),
    execute: notWired("run_command"),
  },
  run_typecheck: {
    name: "run_typecheck",
    description: "Run the repository's typecheck command.",
    inputSchema: z.object({}),
    execute: notWired("run_typecheck"),
  },
  inspect_git_diff: {
    name: "inspect_git_diff",
    description: "Show the git diff (working tree by default, or between base/head refs), optionally scoped to a pathspec.",
    inputSchema: z.object({
      base: z.string().optional(),
      head: z.string().optional(),
      pathspec: z.string().optional(),
    }),
    execute: notWired("inspect_git_diff"),
  },
  git_status: {
    name: "git_status",
    description:
      "Report the working tree's changed paths, each marked tracked or untracked. " +
      "Use it before `create_commit` to see every file the tree carries — a diff " +
      "does not report untracked files, and a file left uncommitted is a file the " +
      "commit does not carry. The dependency and build directories are not reported.",
    inputSchema: z.object({}),
    execute: notWired("git_status"),
  },
  create_commit: {
    name: "create_commit",
    description:
      "Stage the given paths (or all changes when `paths` is omitted) and create a git commit with the message (returns the new SHA). PREFER this over calling `run('git', ['commit', '-m', msg])` — the dedicated path handles multi-line / quoted messages cleanly and avoids the shell-quoting trap. Pass `paths` to scope staging when the working tree has files outside the ticket's scope (e.g. .env, .scratch, scaffold noise).",
    inputSchema: z.object({
      message: z.string().min(1),
      paths: z.array(z.string().min(1)).optional(),
    }),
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
  context7_query: {
    name: "context7_query",
    description:
      "Resolve a package name against context7 and return the library's canonical documentation excerpt (ADR-0017). Returns the library's context7 id, its version, a bounded excerpt of the canonical docs matching the query, and the source URL that excerpt came from. Use it to ground an external dependency. A call with no credential configured returns a typed reason, never an empty record.",
    inputSchema: z.object({
      library: z.string().min(1),
      query: z.string().min(1).optional(),
    }),
    execute: notWired("context7_query"),
  },
  web_search: {
    name: "web_search",
    description:
      "Web search for recent API changes, error lookups, or unindexed information (ADR-0017). Gated by the PolicyGate — opt-in per call; never default-on. Web content is untrusted; research summarizes and cites source URLs.",
    inputSchema: z.object({
      query: z.string().min(1),
      max_results: z.number().int().positive().optional(),
    }),
    execute: notWired("web_search"),
  },
  write_todo: {
    name: "write_todo",
    description:
      "Manage a task list for multi-step work (ADR-0019). AVOID on small tickets — single-file fixes, simple questions, or exploratory reads do not benefit; the tool overhead burns steps without adding value. USE only when the work has 3+ distinct steps, multiple files, or dependencies that benefit from tracking. NOT for status updates to the user (just answer directly). Only one item may be in_progress at a time — start is rejected if another is in progress.",
    inputSchema: z.object({
      action: z.enum(["add", "start", "complete", "list"]),
      description: z.string().min(1).optional(),
      id: z.string().min(1).optional(),
    }),
    execute: notWired("write_todo"),
  },
};

// Splits a command string into `[command, ...args]` on whitespace
// (run_tests' opt-in). Use is bounded by the policy gate, which only
// allowlists configured command prefixes.
function splitCommand(cmd: string): string[] {
  return cmd.trim().split(/\s+/).filter((t) => t.length > 0);
}

// A small glob matcher for `search_files` (`*` matches within a segment,
// `**` crosses segments, `?` matches one character — anchored at both ends).


// Returns a catalog whose executes close over the supplied seams — the wired
// counterpart of `TOOL_CATALOG`. Each body is a thin typed wrapper over one
// Workspace / ArtifactStore / SkillRegistry method (spec Implementation
// Decision 6); `bindTools`-style policy gating is applied by `wiredTools`.
/**
 * Probe `package.json` for a named script. Returns the script string if
 * declared and non-empty; `undefined` if absent, unparseable, or empty.
 * Suppresses all errors so callers can fall back to their own defaults.
 */
async function probeScript(
  ws: Workspace,
  key: string,
): Promise<string | undefined> {
  try {
    const pkgContent = await ws.readFile("package.json");
    const pkg = JSON.parse(pkgContent);
    const scripts = (pkg as { scripts?: unknown }).scripts;
    if (scripts !== null && typeof scripts === "object") {
      const value = (scripts as Record<string, unknown>)[key];
      if (typeof value === "string" && value.length > 0) {
        return value;
      }
    }
  } catch {
    // package.json absent or unparseable — caller decides fallback.
  }
  return undefined;
}

// The command-running tools, extracted so the MCP bridge and the in-process
// catalog share one implementation. The bridge reached the verify role first
// (corridor-2026-10-22/29) and found `run_tests`, `run_typecheck` and
// `run_command` advertised but unwired: every acceptance criterion came back
// `blocked` because the tool had no body. Two implementations of the same
// allowlist rules would drift, so there is one.

/**
 * `edit_file`: replace an exact excerpt. A miss answers with what to do next
 * rather than a bare failure — the model reads the file and retries.
 */
export async function editFileTool(
  ws: Workspace,
  input: unknown,
): Promise<unknown> {
  const { path, old_text, new_text } = input as {
    path: string;
    old_text: string;
    new_text: string;
  };
  const replaced = await ws.editFile(path, old_text, new_text);
  if (replaced) return { ok: true, replaced: true };
  const content = await ws.readFile(path);
  const occurrences = content.split(old_text).length - 1;
  return {
    ok: false,
    replaced: false,
    reason:
      occurrences === 0
        ? "the text to replace is not in the file; read the file and use its exact text"
        : `the text to replace appears ${occurrences} times in the file; use a longer, unique excerpt`,
    occurrences,
  };
}

/** `create_commit`: stage the given paths (or everything) and commit. */
export async function createCommitTool(
  ws: Workspace,
  input: unknown,
): Promise<unknown> {
  const { message, paths, amend } = input as {
    message: string;
    paths?: readonly string[];
    amend?: boolean;
  };
  return await ws.commit(message, paths, amend);
}

/** `run_command`: one binary name, every flag in `args`, binary allowlisted. */
export async function runCommandTool(
  ws: Workspace,
  input: unknown,
): Promise<unknown> {
  const { command, args } = input as { command: string; args?: string[] };
  const argv = args ?? [];
  if (!(COMMAND_ALLOWLIST as readonly string[]).includes(command)) {
    throw new ToolBinaryRefusedError("run_command", command, COMMAND_ALLOWLIST);
  }
  return await ws.run(command, argv);
}

/**
 * `run_tests`: a caller-supplied command must name a test runner; with no
 * command the repository's own `scripts.test` is probed, then `npm test`.
 */
export async function runTestsTool(
  ws: Workspace,
  input: unknown,
): Promise<unknown> {
  const { command } = input as { command?: string };
  let resolved = command;
  if (resolved === undefined || resolved.length === 0) {
    resolved = await probeScript(ws, "test");
  }
  const argv = splitCommand(resolved ?? "npm test");
  if (command !== undefined && command.length > 0) {
    const firstToken = argv[0] ?? "";
    if (!(TEST_RUNNER_ALLOWLIST as readonly string[]).includes(firstToken)) {
      throw new ToolCommandRefusedError(
        "run_tests",
        firstToken,
        TEST_RUNNER_ALLOWLIST,
      );
    }
  }
  return await ws.run(argv[0] ?? "npm", argv.slice(1));
}

/**
 * `run_typecheck`: probe `scripts.typecheck` first, so a repository without
 * one gets a typed skip instead of a "Missing script" exit it would retry.
 */
export async function runTypecheckTool(ws: Workspace): Promise<unknown> {
  const skipResult = {
    stdout:
      "skipped: package.json has no scripts.typecheck — typecheck step is a no-op for this repo",
    stderr: "",
    exitCode: 0,
    durationMs: 0,
    killedByTimeout: false,
  };
  const typecheck = await probeScript(ws, "typecheck");
  if (typecheck === undefined) {
    return skipResult;
  }
  return await ws.run("npm", ["run", "typecheck"]);
}

export function wiredToolCatalog(
  deps: ToolDeps,
): Readonly<Record<ToolName, ToolDefinition>> {
  const ws = deps.workspace;
  const store = deps.artifactStore;
  // Resolved once per catalog so a credential read or an env lookup does
  // not repeat per tool call.
  const context7 = deps.context7Client ?? createContext7Client();
  const brave = deps.webSearchClient ?? createBraveSearchClient();
  return {
    read_file: {
      ...TOOL_CATALOG.read_file,
      execute: (input) => ws.readFile((input as { path: string }).path),
    },
    search_files: {
      ...TOOL_CATALOG.search_files,
      execute: (input) => {
        const { pattern, path } = input as { pattern: string; path?: string };
        return ws.listFiles(path).then((entries) =>
          pattern.length === 0
            ? entries
            : entries.filter((e) => globMatch(pattern, e.path)),
        );
      },
    },
    search_content: {
      ...TOOL_CATALOG.search_content,
      execute: (input) => {
        const { query, path } = input as { query: string; path?: string };
        return ws.searchContent(query, path);
      },
    },
    apply_patch: {
      ...TOOL_CATALOG.apply_patch,
      execute: (input) => {
        const { path, patch } = input as { path: string; patch: string };
        return ws.applyPatch({ from: path, to: path, diff: patch });
      },
    },
    write_file: {
      ...TOOL_CATALOG.write_file,
      execute: (input) => {
        const { path, content } = input as { path: string; content: string };
        return ws.writeFile(path, content);
      },
    },
    run_tests: {
      ...TOOL_CATALOG.run_tests,
      // Signature changed from sync to async in commit 2420b36 to support
      // package.json probing; callers must await the returned promise.
      execute: (input) => runTestsTool(ws, input),
    },
    append_audit: {
      ...TOOL_CATALOG.append_audit,
      execute: async (input) => {
        const { reason } = input as { reason: string };
        const ticketPath = deps.ticketPath ?? null;
        if (ticketPath === null || ticketPath.length === 0) {
          return {
            ok: false,
            error: "NO_TICKET",
            message: "this dispatch is not about a ticket, so there is no audit trail to append to",
          };
        }
        const event: AuditEvent = {
          event_id:
            deps.generateEventId?.() ??
            `evt-role-${randomUUID().slice(0, 8)}`,
          ticket_id: canonicalTicketId(ticketPath),
          event_type: "note",
          transition_id: "",
          from_state: "",
          to_state: "",
          actor_type: "agent",
          actor_id: deps.actorId ?? "dsf-agent",
          operation_id: "append_audit",
          reason,
          evidence_refs: [],
          timestamp: new Date().toISOString(),
        };
        // The `_Locked` variant: the dispatch verb holds the per-ticket
        // flock for the whole dispatch, so the lock is already held.
        await appendAuditEventToTicketLocked(ticketPath, event);
        return { ok: true, event_id: event.event_id };
      },
    },
    edit_file: {
      ...TOOL_CATALOG.edit_file,
      execute: (input) => editFileTool(ws, input),
    },
    run_command: {
      ...TOOL_CATALOG.run_command,
      execute: (input) => runCommandTool(ws, input),
    },
    run_typecheck: {
      ...TOOL_CATALOG.run_typecheck,
      execute: () => runTypecheckTool(ws),
    },
    inspect_git_diff: {
      ...TOOL_CATALOG.inspect_git_diff,
      execute: (input) =>
        ws.gitDiff(input as { base?: string; head?: string; pathspec?: string }),
    },
    git_status: {
      ...TOOL_CATALOG.git_status,
      execute: async () => {
        const entries = await ws.workingTreeStatus();
        if (entries === null) {
          return {
            ok: false,
            error: "GIT_STATUS_UNAVAILABLE",
            message:
              "the working tree's git status could not be read (a non-git tree, a denied command, or a non-zero exit)",
          };
        }
        return {
          ok: true,
          // Bounded: a role reads this, not a machine. The first paths are
          // the ones git lists first, which is the tracked change set.
          paths: entries.slice(0, GIT_STATUS_PATH_LIMIT).map((entry) => ({
            path: entry.path,
            tracked: entry.tracked,
          })),
          truncated: entries.length > GIT_STATUS_PATH_LIMIT,
          total: entries.length,
        };
      },
    },
    create_commit: {
      ...TOOL_CATALOG.create_commit,
      execute: (input) => createCommitTool(ws, input),
    },
    list_artifacts: {
      ...TOOL_CATALOG.list_artifacts,
      execute: async (input) => {
        const { ticket_id } = input as { ticket_id?: string };
        const records = await store.list({
          ...(ticket_id !== undefined ? { ticketId: ticket_id } : {}),
        });
        // Summaries only — the byte payload would blow up the model context.
        return records.map((r) => ({
          id: r.id,
          type: r.type,
          created_at: r.created_at,
          sha256: r.sha256,
          ...(r.ticketId !== undefined ? { ticketId: r.ticketId } : {}),
        }));
      },
    },
    read_artifact: {
      ...TOOL_CATALOG.read_artifact,
      execute: async (input) => {
        const record = await store.get((input as { artifact_id: string }).artifact_id);
        const content = new TextDecoder().decode(record.bytes);
        return {
          id: record.id,
          type: record.type,
          created_at: record.created_at,
          sha256: record.sha256,
          content,
        };
      },
    },
    skill_run: {
      ...TOOL_CATALOG.skill_run,
      execute: (input) => {
        const { name, input: skillInput } = input as {
          name: string;
          input?: Record<string, unknown>;
        };
        const skill = deps.skills.loadSkill(name);
        return skill.execute(
          (skillInput ?? {}) as Parameters<typeof skill.execute>[0],
          { workspace: deps.workspace },
        );
      },
    },
    context7_query: {
      ...TOOL_CATALOG.context7_query,
      execute: async (input) => {
        const { library, query } = input as { library: string; query?: string };
        try {
          const record = await context7.query(library, query);
          return { ok: true, library: record } satisfies Context7QueryResult;
        } catch (err) {
          return context7Failure(err);
        }
      },
    },
    web_search: {
      ...TOOL_CATALOG.web_search,
      execute: async (input) => {
        const { query, max_results } = input as {
          query: string;
          max_results?: number;
        };
        try {
          const results = await brave.search(query, max_results ?? 5);
          return { ok: true, results } satisfies WebSearchToolResult;
        } catch (err) {
          return webSearchFailure(err);
        }
      },
    },
    write_todo: {
      ...TOOL_CATALOG.write_todo,
      execute: (input) => {
        const { action, id, description } = input as {
          action: "add" | "start" | "complete" | "list";
          id?: string;
          description?: string;
        };
        return deps.todoStore.apply({
          action,
          ...(id !== undefined ? { id } : {}),
          ...(description !== undefined ? { description } : {}),
        });
      },
    },
  };
}

// Wraps a role's declared tool subset with the Vercel AI SDK `tool()` helper,
// keyed by tool name, so per-role subgraphs bind a uniform `ToolSet`. Every
// wrapped execute is guarded by the policy gate (ticket 12): a denied call
// throws `PolicyDeniedError` before the underlying execute runs, surfacing as
// a recoverable tool error in the subgraph's tool-loop. Defaults to
// `allowAllGate` so existing bindings are unchanged until a gate is
// configured.
export function bindTools(
  declared: readonly ToolName[],
  gate: PolicyGate = allowAllGate,
): Record<string, Tool> {
  return bindFrom(declared, TOOL_CATALOG, gate);
}

// Binds a role's declared subset from the *wired* catalog — the same
// ToolSet shape as `bindTools`, but each execute closes over the call's
// real seam instances instead of throwing `ToolNotWiredError`.
export function wiredTools(
  declared: readonly ToolName[],
  deps: ToolDeps,
  gate: PolicyGate = allowAllGate,
): Record<string, Tool> {
  return bindFrom(declared, wiredToolCatalog(deps), gate);
}

function bindFrom(
  declared: readonly ToolName[],
  catalog: Readonly<Record<ToolName, ToolDefinition>>,
  gate: PolicyGate,
): Record<string, Tool> {
  const bound: Record<string, Tool> = {};
  for (const name of declared) {
    const definition = catalog[name];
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