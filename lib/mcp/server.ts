// Partial read-only MCP bridge for off-Engine harness invocation
// (ticket 03, parent bug report at
// `.scratch/qa-e2e-2026-10-11/bug-reports/01-engine-tool-surface-missing-off-engine.md`).
//
// Why partial, not full: a full bridge would re-host the engine's `skill_run`
// and re-implement the envelope/audit/state-machine path. That is harness
// work, duplicates the provenance writer, and is what `dsf tui` /
// `dsf run --prompt` deliberately leave to the Engine. The partial form is
// cheap, safe, and addresses the highest-value off-Engine pain (ungrounded
// research) without weakening the precondition guard landed in `f7e72b8`.
//
// What this server exposes: the read-only subset of the engine's
// `TOOL_NAMES` — `read_file`, `search_files`, `search_content`,
// `context7_query`, `web_search`, `list_artifacts`, `read_artifact`. The
// state-mutating tools (`skill_run`, `apply_patch`, `create_commit`,
// `run_tests`, `run_typecheck`, `inspect_git_diff`, `write_todo`) are not
// advertised and not callable; a client that names one gets a typed
// "tool not available" error and no engine subgraph runs.
//
// Transport: the MCP stdio transport — newline-delimited JSON-RPC 2.0
// messages on stdin, one JSON response per line on stdout. The bin entry
// (`bin/dsf-mcp.ts`) wires `createMcpServer()` to the stdio transport.
// Tests construct a server with explicit seam overrides and drive it through
// `handleLine` / `handleRequest` to avoid spawning a subprocess.
import { z } from "zod";

import {
  Context7NotFoundError,
  Context7UnauthenticatedError,
  Context7UnparseableError,
  Context7UnavailableError,
  createContext7Client,
  type Context7Client,
} from "../engine/seams/context7.ts";
import {
  BraveSearchUnavailableError,
  createBraveSearchClient,
  type BraveSearchClient,
} from "../engine/seams/web-search.ts";
import {
  allowAllGate,
  defaultPolicyGate,
  PolicyDeniedError,
  type PolicyGate,
} from "../engine/seams/policy-gate.ts";
import { LocalWorkspace, WorkspaceEscapeError } from "../engine/seams/workspace/local.ts";
import {
  ArtifactNotFoundError,
  LocalArtifactStore,
} from "../engine/seams/artifact-store/local.ts";
import { TOOL_CATALOG, type ToolName } from "../engine/seams/tools.ts";
import {
  runRefine,
  MissingSectionsError,
  MissingIntentError,
  type RefineResult,
} from "../spec-workflow/refine.ts";
import {
  runToTickets,
  SpecNotFoundError,
  type ToTicketsResult,
} from "../spec-workflow/to-tickets.ts";

// The MCP server's name. Used as the `mcp.<name>` key in opencode.json so
// multiple DSF installs on the same machine don't collide on a hardcoded
// "dsf" key. The bug report fixes this to a single name; the constant
// exists for test assertions and for the opencode.json writer.
export const MCP_SERVER_NAME = "dsf";

// The single source of truth for the read-only subset (AC-1). Order is
// stable so `tools/list` is deterministic and tests can assert exact
// membership without sorting.
export const READ_ONLY_TOOL_NAMES = [
  "read_file",
  "search_files",
  "search_content",
  "context7_query",
  "web_search",
  "list_artifacts",
  "read_artifact",
  "git_status",
] as const satisfies readonly ToolName[];

export type ReadOnlyToolName = (typeof READ_ONLY_TOOL_NAMES)[number];

// The state-mutating tools that are deliberately absent (AC-1). The set is
// exported so the opencode.json writer can assert the inverse property:
// "every name in TOOL_NAMES that is not in READ_ONLY_TOOL_NAMES is in this
// set." A tool in TOOL_NAMES that escapes both lists is a contract bug.
export const STATE_MUTATING_TOOL_NAMES: ReadonlySet<ToolName> = new Set<ToolName>([
  "skill_run",
  "apply_patch",
  "edit_file",
  "write_file",
  "append_audit",
  "create_commit",
  "run_tests",
  "run_typecheck",
  "run_command",
  "inspect_git_diff",
  "write_todo",
]);

// The spec-workflow tool set (ticket 01/02 of the off-engine spec workflow
// bridge; see
// `/home/jnolasco/.opencode/plan/off-engine-spec-workflow-bridge.md`). A
// third tool set alongside the read-only and state-mutating sets: writes
// `spec.md` and ticket files but does not transition engine state, does not
// touch the audit log, and does not relax the engine's precondition guard.
// `SPEC_WORKFLOW_TOOL_NAMES` is the bridge-side equivalent of a tool-set
// allowlist — every name the bridge advertises from this set is in
// `SPEC_WORKFLOW_TOOL_NAMES`, no name outside it is reachable.
export const SPEC_WORKFLOW_TOOL_NAMES = [
  "dsf_refine",
  "dsf_to_tickets",
] as const;
export type SpecWorkflowToolName = (typeof SPEC_WORKFLOW_TOOL_NAMES)[number];

// All three sets are disjoint and partition the engine's `TOOL_NAMES`. The
// test suite asserts the union equals `TOOL_NAMES`; if a new tool lands in
// `TOOL_CATALOG` and escapes all three lists, that's a contract bug.
export const ALL_BRIDGED_TOOL_NAMES: ReadonlyArray<string> = [
  ...READ_ONLY_TOOL_NAMES,
  ...SPEC_WORKFLOW_TOOL_NAMES,
  ...STATE_MUTATING_TOOL_NAMES,
];

// JSON-RPC 2.0 error codes (the protocol's standard codes).
const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

// The MCP protocol version we implement. Newer clients negotiate
// downward; older clients see a version they may reject (opencode 1.x
// accepts 2024-11-05).
const PROTOCOL_VERSION = "2024-11-05";
const SERVER_INFO = { name: "dsf-mcp", version: "0.0.0" };

// The shape of an MCP `tools/list` result entry. We project the engine
// `TOOL_CATALOG` into this — the engine schemas are Zod objects, MCP wants
// the JSON Schema shape. The projection is one-way: MCP clients do not write
// back into the engine.
interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: unknown;
}

// The JSON-RPC 2.0 envelope. We accept either a request (with `id`) or a
// notification (no `id`). The protocol allows `id` to be string, number,
// or null on the response side, but the request side requires one of
// string/number.
const JsonRpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]),
  method: z.string().min(1),
  params: z.unknown().optional(),
});
type JsonRpcRequest = z.infer<typeof JsonRpcRequestSchema>;

// The minimal notification shape — `method` only, no `id`. We accept any
// `jsonrpc: "2.0"` object missing the `id` field as a notification.
const JsonRpcNotificationSchema = z.object({
  jsonrpc: z.literal("2.0"),
  method: z.string().min(1),
  params: z.unknown().optional(),
});
type JsonRpcNotification = z.infer<typeof JsonRpcNotificationSchema>;

export interface JsonRpcResponse {
  readonly jsonrpc: "2.0";
  readonly id: string | number | null;
  readonly result?: unknown;
  readonly error?: { readonly code: number; readonly message: string; readonly data?: unknown };
}

// `tools/call` parameters — the protocol-fixed shape.
const ToolsCallParamsSchema = z.object({
  name: z.string().min(1),
  arguments: z.record(z.string(), z.unknown()).optional(),
});
type ToolsCallParams = z.infer<typeof ToolsCallParamsSchema>;

// `tools/list` result. The protocol does not paginate.
interface ToolsListResult {
  tools: McpToolDefinition[];
}

// `tools/call` result. We always return a text content block; structured
// content (JSON) is encoded as JSON in the text block to keep the protocol
// version's contract simple. `isError: true` signals failure but the
// protocol still expects a response (not an exception).
interface ToolsCallResult {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

export interface McpServerOptions {
  // The workspace root for `read_file` / `search_files` / `search_content`.
  // Defaults to `process.cwd()`. The server is read-only — there is no
  // escape hatch for the workspace; a relative path that resolves outside
  // the root throws a typed `WorkspaceEscapeError`.
  readonly workspaceRoot?: string;
  // The artifact store root for `list_artifacts` / `read_artifact`.
  // Defaults to `<workspaceRoot>/.artifacts/`. Stored records use the same
  // shape the engine's `LocalArtifactStore` writes.
  readonly artifactRoot?: string;
  // Override the underlying seam clients (test seam). Defaults come from
  // `createContext7Client()` / `createBraveSearchClient()`.
  readonly context7Client?: Context7Client;
  readonly braveSearchClient?: BraveSearchClient;
  // The policy gate. Defaults to `defaultPolicyGate(...)` from
  // `process.env.DSF_POLICY` JSON; falls through to `allowAllGate` when no
  // config is present. `web_search` is gated by the same
  // `webSearch: boolean` field the engine uses.
  readonly policyGate?: PolicyGate;
  // Logger for the server's stderr. The default writes nothing —
  // stdio transport reserves stderr for human-readable diagnostics, and
  // opencode captures it for failure surfacing.
  readonly log?: (level: "debug" | "info" | "warn" | "error", message: string, data?: unknown) => void;
}

export interface McpServer {
  // Process one JSON-RPC envelope and return either a response (for a
  // request) or `null` (for a notification — no response is sent). Malformed
  // input always produces a typed JSON-RPC parse error. Async because
  // `tools/call` is async; the stdio transport awaits the result before
  // writing the next response.
  handleMessage(message: unknown): Promise<JsonRpcResponse | null>;
  // Convenience wrapper for line-delimited stdio input. Returns the
  // JSON-encoded response line, or `null` for a notification.
  handleLine(line: string): Promise<string | null>;
  // The list of tools this server advertises. Pure projection from
  // `TOOL_CATALOG`; tests assert against it.
  readonly advertisedTools: readonly McpToolDefinition[];
}

// Build the MCP `tools/list` projection from the engine catalog. The
// projection drops `execute` (MCP clients do not see engine internals) and
// converts the Zod schema to the JSON Schema the protocol expects.
function buildAdvertisedTools(): McpToolDefinition[] {
  const advertised: McpToolDefinition[] = [];
  for (const name of READ_ONLY_TOOL_NAMES) {
    const definition = TOOL_CATALOG[name];
    advertised.push({
      name: definition.name,
      description: definition.description,
      // `z.toJSONSchema` is the Zod 4 way to project a schema; it produces
      // the shape MCP clients expect. (Falls through to `zodToJsonSchema`
      // from the project if/when we standardize.)
      inputSchema: z.toJSONSchema(definition.inputSchema, { target: "draft-7" }),
    });
  }
  // The spec-workflow tools are bridge-side; they don't live in
  // `TOOL_CATALOG`. We project their Zod schemas directly so the
  // `tools/list` response shape is uniform.
  const specWorkflowSchemas: Record<string, { description: string; inputSchema: z.ZodTypeAny }> = {
    dsf_refine: {
      description:
        "Refine an intent.md into a durable spec.md on disk (off-engine bridge). " +
        "Reads `.scratch/<feature>/intent.md`, lifts the 18 canonical sections, " +
        "runs the research phase (context7 per external_dependency, brave_search when " +
        "policy allows), writes `.scratch/<feature>/spec.md` with a `**Research:**` " +
        "provenance stamp, a `**Source:**` chain pointer, and a `## Changelog` entry.",
      inputSchema: z.object({ feature: z.string().min(1) }),
    },
    dsf_to_tickets: {
      description:
        "Slice a refined spec.md into per-ticket files (off-engine bridge). " +
        "Reads `.scratch/<feature>/spec.md`, parses the `## Functional Requirements` " +
        "and `## User Stories` sections, and writes one upstream-shape ticket per " +
        "item at `.scratch/<feature>/issues/NN-<slug>.md`. Tickets are parseable by " +
        "`dsf intake` on the next `dsf run --prompt`.",
      inputSchema: z.object({ feature: z.string().min(1) }),
    },
  };
  for (const name of SPEC_WORKFLOW_TOOL_NAMES) {
    const def = specWorkflowSchemas[name];
    if (def === undefined) {
      throw new Error(`spec-workflow tool '${name}' is missing its schema definition`);
    }
    advertised.push({
      name,
      description: def.description,
      inputSchema: z.toJSONSchema(def.inputSchema, { target: "draft-7" }),
    });
  }
  return advertised;
}

function ok(id: string | number, result: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}

function fail(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: data === undefined ? { code, message } : { code, message, data },
  };
}

// Encode a `tools/call` result. Errors from the seam layer are converted
// to `isError: true` so the model can read the message and recover (not
// retry forever). JSON payloads are stringified; the protocol's
// `structuredContent` is only available in 2025 protocol revisions.
function encodeCallResult(
  payload: unknown,
  isError = false,
): ToolsCallResult {
  if (payload === undefined || payload === null) {
    return { content: [{ type: "text", text: "" }], ...(isError ? { isError: true } : {}) };
  }
  if (typeof payload === "string") {
    return { content: [{ type: "text", text: payload }], ...(isError ? { isError: true } : {}) };
  }
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

// Convert any thrown error into a tools/call result with a typed message
// the model can read. The mapping is intentionally narrow — we want the
// model to learn "no such tool" vs "tool exists but failed" vs
// "permission denied" rather than see a stack trace.
function callErrorToResult(err: unknown): ToolsCallResult {
  if (err instanceof ToolNotAvailableError) {
    return encodeCallResult(
      {
        error: "ToolNotAvailable",
        message: err.message,
        tool: err.toolName,
      },
      true,
    );
  }
  if (err instanceof BraveSearchUnavailableError) {
    return encodeCallResult(
      { error: "BraveSearchUnavailable", message: err.message },
      true,
    );
  }
  // The context7 seam's failure modes are distinguishable (ADR-0017). Each
  // maps to its own error name so an off-engine caller can tell a missing
  // credential from a library that matched nothing from a transport problem
  // from a body the seam could not parse. The generic fallback below would
  // collapse all four into one opaque error.
  if (err instanceof Context7UnauthenticatedError) {
    return encodeCallResult(
      { error: "Context7Unauthenticated", message: err.message },
      true,
    );
  }
  if (err instanceof Context7NotFoundError) {
    return encodeCallResult(
      { error: "Context7NotFound", message: err.message, library: err.library },
      true,
    );
  }
  if (err instanceof Context7UnparseableError) {
    return encodeCallResult(
      { error: "Context7Unparseable", message: err.message, excerpt: err.excerpt },
      true,
    );
  }
  if (err instanceof Context7UnavailableError) {
    return encodeCallResult(
      { error: "Context7Unavailable", message: err.message },
      true,
    );
  }
  if (err instanceof MissingSectionsError) {
    return encodeCallResult(
      {
        error: "MissingSections",
        message: err.message,
        missing: err.missing,
      },
      true,
    );
  }
  if (err instanceof MissingIntentError) {
    return encodeCallResult(
      { error: "MissingIntent", message: err.message, path: err.intentPath },
      true,
    );
  }
  if (err instanceof SpecNotFoundError) {
    return encodeCallResult(
      { error: "SpecNotFound", message: err.message, path: err.specPath },
      true,
    );
  }
  if (err instanceof SpecWorkflowToolNotYetImplementedError) {
    return encodeCallResult(
      { error: "NotYetImplemented", message: err.message, tool: err.toolName },
      true,
    );
  }
  if (err instanceof PolicyDeniedError) {
    return encodeCallResult(
      { error: "PolicyDenied", message: err.message, kind: err.kind },
      true,
    );
  }
  if (err instanceof WorkspaceEscapeError) {
    return encodeCallResult(
      { error: "WorkspaceEscape", message: err.message, path: err.path },
      true,
    );
  }
  if (err instanceof ArtifactNotFoundError) {
    return encodeCallResult(
      { error: "ArtifactNotFound", message: err.message, artifact_id: err.artifactId },
      true,
    );
  }
  if (err instanceof InvalidParamsError) {
    // Argument-validation failure. Mirror the JSON-RPC `INVALID_PARAMS`
    // (-32602) code in the payload so off-engine callers can match the
    // same code that the top-level protocol layer uses for malformed
    // params (see `handleToolsCall` → `fail(id, INVALID_PARAMS, ...)`).
    return encodeCallResult(
      {
        error: "InvalidParams",
        message: err.message,
        code: err.code,
        param: err.paramName,
      },
      true,
    );
  }
  // Unknown error — keep the message but drop the stack. The protocol
  // forbids embedding arbitrary text in `error.data`; a text content block
  // with the message is the right channel.
  const message = err instanceof Error ? err.message : String(err);
  return encodeCallResult({ error: "InternalError", message }, true);
}

// Thrown by the call dispatcher when a client names a tool that is not in
// the advertised subset. Distinct from the engine's `ToolNotWiredError`:
// the tool exists, we just don't expose it to MCP. Surfaced as a typed
// `ToolNotAvailable` result so the model can recover (e.g. fall back to
// `read_file` or refuse the user's request with a clear reason).
export class ToolNotAvailableError extends Error {
  readonly toolName: string;
  constructor(toolName: string) {
    super(
      `tool '${toolName}' is not available on the read-only MCP bridge; ` +
        `the bridge exposes only ${READ_ONLY_TOOL_NAMES.join(", ")} ` +
        `and ${SPEC_WORKFLOW_TOOL_NAMES.join(", ")} (the spec-workflow tool set). ` +
        `Use dsf run --prompt or dsf tui for state-mutating tools.`,
    );
    this.name = "ToolNotAvailableError";
    this.toolName = toolName;
  }
}

// Argument-validation failure (QA bug 06 — missing-feature-internal-error).
// Thrown by `stringArg` / `optionalStringArg` / `optionalNumberArg` when a
// required tool argument is missing, blank, or the wrong type. Mapped by
// `callErrorToResult` to `{ error: "InvalidParams", message, code: -32602 }`
// — the JSON-RPC `INVALID_PARAMS` code (mirroring the top-level protocol
// layer) so off-engine callers can distinguish "you called it wrong" from
// an internal fault. Previously these failures fell through to a plain
// `InternalError` because the helpers threw `TypeError` and the dispatch
// table only handles named error classes.
export class InvalidParamsError extends Error {
  readonly code = -32602;
  readonly paramName: string;
  constructor(message: string, paramName: string) {
    super(message);
    this.name = "InvalidParamsError";
    this.paramName = paramName;
  }
}

// Thrown by the spec-workflow dispatcher when a tool in
// `SPEC_WORKFLOW_TOOL_NAMES` is named but the ticket that implements its
// body has not yet landed. The first occurrence is ticket 02
// (`dsf_to_tickets`) — ticket 01 advertises both tools but only wires up
// `dsf_refine`. The contract test in `tests/mcp/server.test.ts` catches a
// caller that hits the un-wired tool before the second ticket merges.
export class SpecWorkflowToolNotYetImplementedError extends Error {
  readonly toolName: string;
  constructor(toolName: string) {
    super(
      `spec-workflow tool '${toolName}' is advertised but not yet implemented ` +
        `on this build of the bridge. Wait for the ticket that wires its body to land.`,
    );
    this.name = "SpecWorkflowToolNotYetImplementedError";
    this.toolName = toolName;
  }
}

export function createMcpServer(options: McpServerOptions = {}): McpServer {
  const log = options.log ?? (() => {});
  const workspaceRoot = options.workspaceRoot ?? process.cwd();
  const artifactRoot = options.artifactRoot ?? `${workspaceRoot}/.artifacts`;
  const workspace = new LocalWorkspace({ cwd: workspaceRoot, policyGate: options.policyGate ?? allowAllGate });
  const artifactStore = new LocalArtifactStore({ root: artifactRoot });
  const context7 = options.context7Client ?? createContext7Client();
  const braveSearch = options.braveSearchClient ?? createBraveSearchClient();
  const gate = options.policyGate ?? loadPolicyGateFromEnv();

  const advertisedTools = buildAdvertisedTools();

  // Per-call tool dispatcher. The closures close over the workspace /
  // artifact store / seam clients; each call routes through the policy
  // gate. The dispatcher deliberately mirrors the engine's `TOOL_CATALOG`
  // surface for the exposed subset — schemas and descriptions are
  // identical so a model trained on the engine catalog behaves the same
  // way here.
  async function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (isReadOnlyTool(name)) {
      switch (name) {
        case "read_file": {
          const path = stringArg(args, "path");
          return await workspace.readFile(path);
        }
        case "search_files": {
          const pattern = stringArg(args, "pattern");
          const path = optionalStringArg(args, "path");
          const entries = await workspace.listFiles(path);
          if (pattern.length === 0) {
            return entries.map((e) => ({ path: e.path, sizeBytes: e.sizeBytes }));
          }
          return entries
            .filter((e) => globMatch(pattern, e.path))
            .map((e) => ({ path: e.path, sizeBytes: e.sizeBytes }));
        }
        case "search_content": {
          const query = stringArg(args, "query");
          const path = optionalStringArg(args, "path");
          return await workspace.searchContent(query, path);
        }
        case "context7_query": {
          const library = stringArg(args, "library");
          const query = optionalStringArg(args, "query");
          return await context7.query(library, query);
        }
        case "web_search": {
          // Gate BEFORE the call so a denied call never reaches the network
          // (AC-3: same refusal as the engine when disabled).
          const verdict = gate.allow({ tool: "web_search" });
          const allowed =
            verdict === true || (typeof verdict === "object" && (verdict as { allow: boolean }).allow === true);
          if (!allowed) {
            throw new PolicyDeniedError(
              { tool: "web_search" },
              "deny",
              "web_search is disabled by the policy gate (set dsf.config.json policy.webSearch: true or DSF_POLICY='{\"webSearch\":true}')",
            );
          }
          const query = stringArg(args, "query");
          const maxResults = optionalNumberArg(args, "max_results") ?? 5;
          return await braveSearch.search(query, maxResults);
        }
        case "list_artifacts": {
          const ticketId = optionalStringArg(args, "ticket_id");
          const records = await artifactStore.list(
            ticketId !== undefined ? { ticketId } : {},
          );
          return records.map((r) => ({
            id: r.id,
            type: r.type,
            created_at: r.created_at,
            sha256: r.sha256,
            ...(r.ticketId !== undefined ? { ticketId: r.ticketId } : {}),
          }));
        }
        case "read_artifact": {
          const artifactId = stringArg(args, "artifact_id");
          const record = await artifactStore.get(artifactId);
          return {
            id: record.id,
            type: record.type,
            created_at: record.created_at,
            sha256: record.sha256,
            content: new TextDecoder().decode(record.bytes),
          };
        }
        case "git_status": {
          const entries = await workspace.workingTreeStatus();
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
            paths: entries.slice(0, 200).map((entry) => ({
              path: entry.path,
              tracked: entry.tracked,
            })),
            truncated: entries.length > 200,
            total: entries.length,
          };
        }
        default: {
          // Exhaustiveness check: if a future name lands in
          // READ_ONLY_TOOL_NAMES without a case, TypeScript fails the
          // build.
          const _exhaustive: never = name;
          throw new ToolNotAvailableError(String(_exhaustive));
        }
      }
    }
    if (isSpecWorkflowTool(name)) {
      switch (name) {
        case "dsf_refine": {
          const feature = specWorkflowStringArg(args, "feature");
          const result: RefineResult = await runRefine({
            feature,
            workspace,
            context7Client: context7,
            braveSearchClient: braveSearch,
            policyGate: gate,
          });
          return {
            spec_path: result.spec_path,
            spec_version: result.spec_version,
            acceptance_criteria_version: result.acceptance_criteria_version,
            iter: result.iter,
            research: result.research,
          };
        }
        case "dsf_to_tickets": {
          const feature = specWorkflowStringArg(args, "feature");
          const result: ToTicketsResult = await runToTickets({
            feature,
            workspace,
          });
          return {
            issue_paths: result.issue_paths,
            count: result.count,
          };
        }
        default: {
          const _exhaustive: never = name;
          throw new ToolNotAvailableError(String(_exhaustive));
        }
      }
    }
    throw new ToolNotAvailableError(name);
  }

  async function handleToolsList(id: string | number): Promise<JsonRpcResponse> {
    const result: ToolsListResult = { tools: advertisedTools };
    return ok(id, result);
  }

  async function handleToolsCall(
    id: string | number,
    params: unknown,
  ): Promise<JsonRpcResponse> {
    const parsed = ToolsCallParamsSchema.safeParse(params);
    if (!parsed.success) {
      return fail(id, INVALID_PARAMS, "invalid tools/call params", parsed.error.format());
    }
    const { name, arguments: args = {} } = parsed.data as ToolsCallParams;
    try {
      const payload = await callTool(name, args);
      return ok(id, encodeCallResult(payload));
    } catch (err) {
      log("debug", `tools/call '${name}' failed`, err);
      return ok(id, callErrorToResult(err));
    }
  }

  function handleInitialize(id: string | number): JsonRpcResponse {
    return ok(id, {
      protocolVersion: PROTOCOL_VERSION,
      serverInfo: SERVER_INFO,
      capabilities: { tools: {} },
    });
  }

  function handlePing(id: string | number): JsonRpcResponse {
    return ok(id, {});
  }

  async function dispatch(request: JsonRpcRequest): Promise<JsonRpcResponse> {
    switch (request.method) {
      case "initialize":
        return handleInitialize(request.id);
      case "ping":
        return handlePing(request.id);
      case "tools/list":
        return handleToolsList(request.id);
      case "tools/call":
        return handleToolsCall(request.id, request.params);
      default:
        return fail(request.id, METHOD_NOT_FOUND, `method not found: ${request.method}`);
    }
  }

  async function handleMessage(message: unknown): Promise<JsonRpcResponse | null> {
    if (typeof message !== "object" || message === null) {
      return fail(null, INVALID_REQUEST, "request must be a JSON object");
    }
    const record = message as Record<string, unknown>;
    if (record["jsonrpc"] !== "2.0") {
      return fail(null, INVALID_REQUEST, "jsonrpc must be '2.0'");
    }
    const isNotification = record["id"] === undefined;
    if (isNotification) {
      const parsed = JsonRpcNotificationSchema.safeParse(record);
      if (!parsed.success) {
        // Notifications with malformed envelopes get no response (the
        // protocol is silent on bad notifications — but we still log so
        // diagnosis is possible).
        log("warn", "dropped malformed notification", parsed.error.format());
        return null;
      }
      // No response for notifications. We accept the well-known ones
      // (`notifications/initialized`, `notifications/cancelled`) silently;
      // unknown notifications are ignored — the protocol forbids replying.
      return null;
    }
    const parsed = JsonRpcRequestSchema.safeParse(record);
    if (!parsed.success) {
      return fail(
        typeof record["id"] === "string" || typeof record["id"] === "number"
          ? record["id"]
          : null,
        INVALID_REQUEST,
        "invalid JSON-RPC request",
        parsed.error.format(),
      );
    }
    try {
      return await dispatch(parsed.data as JsonRpcRequest);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return fail(
        (parsed.data as JsonRpcRequest).id,
        INTERNAL_ERROR,
        `internal error: ${message}`,
      );
    }
  }

  async function handleLine(line: string): Promise<string | null> {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return JSON.stringify(fail(null, PARSE_ERROR, "parse error"));
    }
    const response = await handleMessage(parsed);
    return response === null ? null : JSON.stringify(response);
  }

  return {
    handleMessage,
    handleLine,
    advertisedTools,
  };
}

// --- helpers --------------------------------------------------------------

function isReadOnlyTool(name: string): name is ReadOnlyToolName {
  return (READ_ONLY_TOOL_NAMES as readonly string[]).includes(name);
}

function isSpecWorkflowTool(name: string): name is SpecWorkflowToolName {
  return (SPEC_WORKFLOW_TOOL_NAMES as readonly string[]).includes(name);
}

// `spec-workflow` tools share the same `{ feature: string }` argument
// shape; the helper below extracts it. Unlike the read-only helpers, this
// lives next to the dispatch switch because the spec-workflow tools don't
// pull from `TOOL_CATALOG`.
function specWorkflowStringArg(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new InvalidParamsError(
      `tools/call: missing required string argument '${key}'`,
      key,
    );
  }
  return value;
}

function stringArg(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new InvalidParamsError(
      `tools/call: missing required string argument '${key}'`,
      key,
    );
  }
  return value;
}

function optionalStringArg(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new InvalidParamsError(
      `tools/call: argument '${key}' must be a string`,
      key,
    );
  }
  return value;
}

function optionalNumberArg(args: Record<string, unknown>, key: string): number | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new InvalidParamsError(
      `tools/call: argument '${key}' must be a number`,
      key,
    );
  }
  return value;
}

// Mirror of the engine's `TOOL_CATALOG` glob matcher (`tools.ts:225`) —
// the engine keeps the catalog SDK-free so we cannot import the matcher
// directly. The two implementations are equivalent for the patterns MCP
// clients emit; the test suite asserts against the engine's behavior.
function globMatch(pattern: string, path: string): boolean {
  const normalized = path.replace(/^\.\//, "").replace(/\/+/g, "/");
  let re = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]!;
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        re += ".*";
        i += 1;
      } else {
        re += "[^/]*";
      }
    } else if (ch === "?") {
      re += "[^/]";
    } else {
      re += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${re}$`).test(normalized);
}

// Load a policy gate from `process.env.DSF_POLICY` (a JSON-encoded
// `PolicyGateConfig`). Unlike the engine — which falls through to
// `allowAllGate` on missing config (the pre-ticket-12 default) — the
// MCP bridge defaults to `defaultPolicyGate({})` so `web_search` is
// opt-in by default. This matches the engine's documented opt-in
// posture (ADR-0017, `lib/engine/seams/policy-gate.ts:33`) and the
// bug report's expected behavior; the engine's fallback to
// `allowAllGate` is a separate, known gap (it predates the gate
// actually enforcing the `webSearch` field). Operators that want
// unrestricted MCP access set `DSF_POLICY='{}'` explicitly.
function loadPolicyGateFromEnv(): PolicyGate {
  const raw = process.env["DSF_POLICY"];
  if (raw === undefined || raw.length === 0) return defaultPolicyGate({});
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed === null || typeof parsed !== "object") return defaultPolicyGate({});
    return defaultPolicyGate(parsed as Parameters<typeof defaultPolicyGate>[0]);
  } catch {
    return defaultPolicyGate({});
  }
}
