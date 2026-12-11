// Partial read-only MCP bridge for off-Engine harness invocation
// (ticket 03, parent bug report at
// `.scratch/qa-e2e-2026-10-11/bug-reports/01-engine-tool-surface-missing-off-engine.md`).
//
// Why partial, not full: a full bridge would re-host the engine's `skill_run`
// and re-implement the envelope/audit/state-machine path. That is harness
// work, duplicates the provenance writer, and is what `l3sf tui` /
// `l3sf run --prompt` deliberately leave to the Engine. The partial form is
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
// (`bin/l3sf-mcp.ts`) wires `createMcpServer()` to the stdio transport.
// Tests construct a server with explicit seam overrides and drive it through
// `handleLine` / `handleRequest` to avoid spawning a subprocess.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve as resolvePath } from "node:path";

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
import { globMatch } from "../glob.ts";
import { LocalWorkspace, WorkspaceEscapeError } from "../engine/seams/workspace/local.ts";
import {
  ArtifactNotFoundError,
  LocalArtifactStore,
} from "../engine/seams/artifact-store/local.ts";
import {
  TOOL_CATALOG,
  createCommitTool,
  editFileTool,
  runCommandTool,
  runTestsTool,
  runTypecheckTool,
  type ToolName,
} from "../engine/seams/tools.ts";
import { RoleEnvelopeSchema } from "../engine/envelope_impl/schemas.ts";
import { ResearchArtifactSchema } from "../../skills/l3sf-research/schemas.ts";
import { researchArtifactEnvelope, researchArtifactOf } from "../engine/research-artifact.ts";
import { readRolePrompt } from "../engine/role-prompt-file.ts";
import { withInvocationUserTurn } from "../engine/langgraph/role-prompt-sections.ts";
import { resolveL3sfHome } from "../engine/l3sf-home.ts";
import { ROLE_TOOLING, isRole } from "../engine/role-tooling.ts";
import type { Role } from "../engine/langgraph/roles.ts";
import { TodoStore } from "../engine/seams/todo-store.ts";
import { appendAuditEventToTicketLocked, parseTicketContent } from "../ticket-file.ts";
import { canonicalTicketId, type AuditEvent } from "../audit-log.ts";
import { isVerbatimQuote, ticketNarrativeText } from "../triage-quote.ts";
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
import { ErrorRegistry } from "./error-registry.ts";

// The MCP server's name. Used as the `mcp.<name>` key in opencode.json so
// multiple L3SF installs on the same machine don't collide on a hardcoded
// "l3sf" key. The bug report fixes this to a single name; the constant
// exists for test assertions and for the opencode.json writer.
export const MCP_SERVER_NAME = "l3sf";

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
// `plan/off-engine-spec-workflow-bridge.md`). A
// third tool set alongside the read-only and state-mutating sets: writes
// `spec.md` and ticket files but does not transition engine state, does not
// touch the audit log, and does not relax the engine's precondition guard.
// `SPEC_WORKFLOW_TOOL_NAMES` is the bridge-side equivalent of a tool-set
// allowlist — every name the bridge advertises from this set is in
// `SPEC_WORKFLOW_TOOL_NAMES`, no name outside it is reachable.
export const SPEC_WORKFLOW_TOOL_NAMES = [
  "l3sf_refine",
  "l3sf_to_tickets",
] as const;
export type SpecWorkflowToolName = (typeof SPEC_WORKFLOW_TOOL_NAMES)[number];

// The envelope sink (ADR-0030). A role dispatch on the opencode carrier
// submits its envelope as a tool call: the schema is the role's own envelope
// schema, validation happens at the call boundary, and the validated JSON is
// written to `L3SF_ENVELOPE_OUT` for the engine to read after the run. This
// replaces parsing the model's final message and re-prompting on a parse
// failure.
export const SUBMIT_ENVELOPE_TOOL_NAME = "submit_envelope";

/**
 * The research role's sink. Research produces a `ResearchArtifact`, not a
 * dispatch envelope, so it has its own tool and its own schema. The artifact
 * is wrapped in the same synthetic envelope the native path produces, so
 * both carriers unwrap it the same way.
 */
export const SUBMIT_RESEARCH_ARTIFACT_TOOL_NAME = "submit_research_artifact";

// A role-scoped bridge (ADR-0030). When `L3SF_DISPATCH_ROLE` is set the server
// serves one role dispatch: it advertises that role's declared tools plus the
// envelope sink, and refuses everything else. Without it the bridge keeps its
// off-engine shape (the three tool sets below).
export interface DispatchScope {
  readonly role: Role;
  readonly tools: readonly ToolName[];
  /** Absolute path the validated envelope is written to; null when unset. */
  readonly envelopeOut: string | null;
  /**
   * The ticket this dispatch is about; null when unset. Triage's envelope
   * carries a `body_quote` that must be verbatim ticket text, and the bridge
   * checks it here so the model corrects inside its own loop instead of the
   * engine re-dispatching it.
   */
  readonly ticketPath: string | null;
}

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
const SERVER_INFO = { name: "l3sf-mcp", version: "0.0.0" };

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
  // `process.env.L3SF_POLICY` JSON; falls through to `allowAllGate` when no
  // config is present. `web_search` is gated by the same
  // `webSearch: boolean` field the engine uses.
  readonly policyGate?: PolicyGate;
  // Logger for the server's stderr. The default writes nothing —
  // stdio transport reserves stderr for human-readable diagnostics, and
  // opencode captures it for failure surfacing.
  readonly log?: (level: "debug" | "info" | "warn" | "error", message: string, data?: unknown) => void;
  // The role this bridge serves (ADR-0030). Defaults to
  // `process.env.L3SF_DISPATCH_ROLE`. When set, the server advertises only that
  // role's declared tools; when unset, the off-engine tool sets apply.
  readonly dispatchRole?: string;
  // Where `submit_envelope` writes the validated envelope. Defaults to
  // `process.env.L3SF_ENVELOPE_OUT`. Without it the tool is not advertised.
  readonly envelopeOut?: string;
  // The ticket the dispatch is about. Defaults to `process.env.L3SF_TICKET_PATH`.
  // When set for the triage role, `submit_envelope` checks `body_quote`
  // against the ticket before accepting the envelope.
  readonly ticketPath?: string;
  // The task list backing `write_todo` (ADR-0019). Defaults to a fresh store
  // per server process — the list lives for one dispatch and mutates no
  // workspace file.
  readonly todoStore?: TodoStore;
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
function buildAdvertisedTools(scope: DispatchScope | null): McpToolDefinition[] {
  if (scope !== null) return buildRoleAdvertisedTools(scope);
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
    l3sf_refine: {
      description:
        "Refine an intent.md into a durable spec.md on disk (off-engine bridge). " +
        "Reads `.scratch/<feature>/intent.md`, lifts the 18 canonical sections, " +
        "runs the research phase (context7 per external_dependency, brave_search when " +
        "policy allows), writes `.scratch/<feature>/spec.md` with a `**Research:**` " +
        "provenance stamp, a `**Source:**` chain pointer, and a `## Changelog` entry.",
      inputSchema: z.object({ feature: z.string().min(1) }),
    },
    l3sf_to_tickets: {
      description:
        "Slice a refined spec.md into per-ticket files (off-engine bridge). " +
        "Reads `.scratch/<feature>/spec.md`, parses the `## Functional Requirements` " +
        "and `## User Stories` sections, and writes one upstream-shape ticket per " +
        "item at `.scratch/<feature>/issues/NN-<slug>.md`. Tickets are parseable by " +
        "`l3sf intake` on the next `l3sf run --prompt`.",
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

// The envelope schema for a role. `research` is reached through `skill_run`
// from refine and carries refine's envelope; roles outside the envelope
// vocabulary get no `submit_envelope`.
function envelopeSchemaFor(role: Role): z.ZodTypeAny | undefined {
  const schemas = RoleEnvelopeSchema as Record<string, z.ZodTypeAny>;
  return schemas[role];
}

// A role dispatch sees exactly the tools its schemas.ts declares, plus the
// envelope sink. Anything else is neither advertised nor callable.
function buildRoleAdvertisedTools(scope: DispatchScope): McpToolDefinition[] {
  const advertised: McpToolDefinition[] = [];
  for (const name of scope.tools) {
    const definition = TOOL_CATALOG[name];
    if (definition === undefined) {
      throw new BridgeScopeError(
        "UnknownTool",
        `role '${scope.role}' declares tool '${name}', which is not in the engine catalog`,
        { role: scope.role, tool: name },
      );
    }
    advertised.push({
      name: definition.name,
      description: definition.description,
      inputSchema: z.toJSONSchema(definition.inputSchema, { target: "draft-7" }),
    });
  }
  if (scope.envelopeOut !== null) {
    if (scope.role === "research") {
      advertised.push({
        name: SUBMIT_RESEARCH_ARTIFACT_TOOL_NAME,
        description:
          "Submit the research artifact. This is how the dispatch receives your " +
          "result: call it once, with the artifact's fields as its arguments. An " +
          "invalid artifact is rejected with the failing field path, and you " +
          "correct it and call again.",
        inputSchema: envelopeJsonSchema(ResearchArtifactSchema),
      });
    } else {
      const schema = envelopeSchemaFor(scope.role);
      if (schema !== undefined) {
        advertised.push({
          name: SUBMIT_ENVELOPE_TOOL_NAME,
          description:
            `Submit the ${scope.role} envelope. This is how the dispatch receives ` +
            `your result: call it once, with the complete envelope as its arguments. ` +
            `An invalid envelope is rejected with the failing field path, and you ` +
            `correct it and call again.`,
          inputSchema: envelopeJsonSchema(schema),
        });
      }
    }
  }
  return advertised;
}

// Project the role's envelope schema for the tool listing. A schema Zod
// cannot express as JSON Schema is still validated server-side; the listing
// then carries a permissive object schema rather than failing the dispatch.
function envelopeJsonSchema(schema: z.ZodTypeAny): unknown {
  try {
    return z.toJSONSchema(schema, { target: "draft-7" });
  } catch {
    return { type: "object", additionalProperties: true };
  }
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
// "permission denied" rather than see a stack trace. The registry owns all
// mappings; callErrorToResult is a thin wrapper that delegates to it.
function callErrorToResult(err: unknown): ToolsCallResult {
  if (!(err instanceof Error)) {
    return encodeCallResult({ error: "InternalError", message: String(err) }, true);
  }
  const mapper = mcpErrorRegistry.lookup(err);
  if (mapper === null) {
    // Unknown error — keep the message but drop the stack. The protocol
    // forbids embedding arbitrary text in `error.data`; a text content block
    // with the message is the right channel.
    return encodeCallResult({ error: "InternalError", message: err.message }, true);
  }
  return encodeCallResult(mapper(err), true);
}

// A refusal that belongs to the role scope (ADR-0030): an unknown role, a
// tool outside the role's declared set, a missing envelope sink, or an
// envelope that fails its own schema. Carries a stable `code` and structured
// detail so the model can tell "you called a tool you do not have" from "your
// envelope field is wrong" and correct itself.
export class BridgeScopeError extends Error {
  readonly code: string;
  readonly detail: Record<string, unknown>;
  constructor(code: string, message: string, detail: Record<string, unknown> = {}) {
    super(message);
    this.name = "BridgeScopeError";
    this.code = code;
    this.detail = detail;
  }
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
        `Use l3sf run --prompt or l3sf tui for state-mutating tools.`,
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
// (`l3sf_to_tickets`) — ticket 01 advertises both tools but only wires up
// `l3sf_refine`. The contract test in `tests/mcp/server.test.ts` catches a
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

// ─── Error registry population ────────────────────────────────────────────
//
// Each mapper converts a thrown error into a typed result payload. The
// registry is populated once at module load; lookups are O(n) where n is
// the small fixed set of mapped error types (~11).

function scopeMapper(err: unknown): import("./error-registry.ts").CallResultPayload {
  const e = err as BridgeScopeError;
  return { error: e.code, message: e.message, ...e.detail };
}

function notAvailableMapper(err: unknown): import("./error-registry.ts").CallResultPayload {
  const e = err as ToolNotAvailableError;
  return { error: "ToolNotAvailable", message: e.message, tool: e.toolName };
}

function notFoundMapper(err: unknown): import("./error-registry.ts").CallResultPayload {
  const e = err as ArtifactNotFoundError;
  return { error: "ArtifactNotFound", message: e.message, artifact_id: e.artifactId };
}

function escapeMapper(err: unknown): import("./error-registry.ts").CallResultPayload {
  const e = err as WorkspaceEscapeError;
  return { error: "WorkspaceEscape", message: e.message, path: e.path };
}

function policyMapper(err: unknown): import("./error-registry.ts").CallResultPayload {
  const e = err as PolicyDeniedError;
  return { error: "PolicyDenied", message: e.message, kind: e.kind };
}

function searchUnavailableMapper(err: unknown): import("./error-registry.ts").CallResultPayload {
  const e = err as BraveSearchUnavailableError;
  return { error: "BraveSearchUnavailable", message: e.message };
}

function ctxAuthMapper(err: unknown): import("./error-registry.ts").CallResultPayload {
  const e = err as Context7UnauthenticatedError;
  return { error: "Context7Unauthenticated", message: e.message };
}

function ctxNotFoundMapper(err: unknown): import("./error-registry.ts").CallResultPayload {
  const e = err as Context7NotFoundError;
  return { error: "Context7NotFound", message: e.message, library: e.library };
}

function ctxUnparseableMapper(err: unknown): import("./error-registry.ts").CallResultPayload {
  const e = err as Context7UnparseableError;
  return { error: "Context7Unparseable", message: e.message, excerpt: e.excerpt };
}

function ctxUnavailableMapper(err: unknown): import("./error-registry.ts").CallResultPayload {
  const e = err as Context7UnavailableError;
  return { error: "Context7Unavailable", message: e.message };
}

function missingSectionsMapper(err: unknown): import("./error-registry.ts").CallResultPayload {
  const e = err as MissingSectionsError;
  return { error: "MissingSections", message: e.message, missing: e.missing };
}

function missingIntentMapper(err: unknown): import("./error-registry.ts").CallResultPayload {
  const e = err as MissingIntentError;
  return { error: "MissingIntent", message: e.message, path: e.intentPath };
}

function specNotFoundMapper(err: unknown): import("./error-registry.ts").CallResultPayload {
  const e = err as SpecNotFoundError;
  return { error: "SpecNotFound", message: e.message, path: e.specPath };
}

function notYetImplementedMapper(err: unknown): import("./error-registry.ts").CallResultPayload {
  const e = err as SpecWorkflowToolNotYetImplementedError;
  return { error: "NotYetImplemented", message: e.message, tool: e.toolName };
}

function invalidParamsMapper(err: unknown): import("./error-registry.ts").CallResultPayload {
  // Mirror the JSON-RPC INVALID_PARAMS (-32602) code so off-engine callers
  // can match the same code the top-level protocol layer uses for malformed
  // params.
  const e = err as InvalidParamsError;
  return { error: "InvalidParams", message: e.message, code: e.code, param: e.paramName };
}

export const mcpErrorRegistry = new ErrorRegistry();
mcpErrorRegistry.register(BridgeScopeError, scopeMapper);
mcpErrorRegistry.register(ToolNotAvailableError, notAvailableMapper);
mcpErrorRegistry.register(InvalidParamsError, invalidParamsMapper);
mcpErrorRegistry.register(SpecWorkflowToolNotYetImplementedError, notYetImplementedMapper);
mcpErrorRegistry.register(BraveSearchUnavailableError, searchUnavailableMapper);
mcpErrorRegistry.register(Context7UnauthenticatedError, ctxAuthMapper);
mcpErrorRegistry.register(Context7NotFoundError, ctxNotFoundMapper);
mcpErrorRegistry.register(Context7UnparseableError, ctxUnparseableMapper);
mcpErrorRegistry.register(Context7UnavailableError, ctxUnavailableMapper);
mcpErrorRegistry.register(PolicyDeniedError, policyMapper);
mcpErrorRegistry.register(MissingSectionsError, missingSectionsMapper);
mcpErrorRegistry.register(MissingIntentError, missingIntentMapper);
mcpErrorRegistry.register(SpecNotFoundError, specNotFoundMapper);
mcpErrorRegistry.register(WorkspaceEscapeError, escapeMapper);
mcpErrorRegistry.register(ArtifactNotFoundError, notFoundMapper);

export function createMcpServer(options: McpServerOptions = {}): McpServer {
  const log = options.log ?? (() => {});
  const workspaceRoot =
    options.workspaceRoot ?? process.env.L3SF_WORKSPACE ?? process.cwd();
  const artifactRoot = options.artifactRoot ?? `${workspaceRoot}/.artifacts`;
  const workspace = new LocalWorkspace({ cwd: workspaceRoot, policyGate: options.policyGate ?? allowAllGate });
  const artifactStore = new LocalArtifactStore({ root: artifactRoot });
  const context7 = options.context7Client ?? createContext7Client();
  const braveSearch = options.braveSearchClient ?? createBraveSearchClient();
  const gate = options.policyGate ?? loadPolicyGateFromEnv();
  const todoStore = options.todoStore ?? new TodoStore();

  // The role scope (ADR-0030). A dispatch names the role it serves; an
  // unknown name is refused at construction rather than served as an empty
  // tool list.
  const dispatchRole = (options.dispatchRole ?? process.env.L3SF_DISPATCH_ROLE ?? "").trim();
  const envelopeOut = (options.envelopeOut ?? process.env.L3SF_ENVELOPE_OUT ?? "").trim();
  const ticketPathRaw = (options.ticketPath ?? process.env.L3SF_TICKET_PATH ?? "").trim();
  let scope: DispatchScope | null = null;
  if (dispatchRole.length > 0) {
    if (!isRole(dispatchRole)) {
      throw new BridgeScopeError(
        "UnknownRole",
        `'${dispatchRole}' is not a role this bridge serves; known roles: ` +
          `${Object.keys(ROLE_TOOLING).join(", ")}`,
        { role: dispatchRole },
      );
    }
    scope = {
      role: dispatchRole,
      tools: ROLE_TOOLING[dispatchRole].tools,
      envelopeOut: envelopeOut.length > 0 ? envelopeOut : null,
      ticketPath:
        ticketPathRaw.length > 0
          ? isAbsolute(ticketPathRaw)
            ? ticketPathRaw
            : resolvePath(workspaceRoot, ticketPathRaw)
          : null,
    };
  }

  const advertisedTools = buildAdvertisedTools(scope);

  // Per-call tool dispatcher. The closures close over the workspace /
  // artifact store / seam clients; each call routes through the policy
  // gate. The dispatcher deliberately mirrors the engine's `TOOL_CATALOG`
  // surface for the exposed subset — schemas and descriptions are
  // identical so a model trained on the engine catalog behaves the same
  // way here.
  async function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (scope !== null) {
      if (name === SUBMIT_ENVELOPE_TOOL_NAME) {
        return submitEnvelope(scope, args);
      }
      if (name === SUBMIT_RESEARCH_ARTIFACT_TOOL_NAME) {
        return submitResearchArtifact(scope, args);
      }
      if (!scope.tools.includes(name as ToolName)) {
        throw new BridgeScopeError(
          "ToolOutsideRoleScope",
          `tool '${name}' is not in the ${scope.role} role's tool set; this dispatch ` +
            `serves only ${[...scope.tools, SUBMIT_ENVELOPE_TOOL_NAME].join(", ")}`,
          { role: scope.role, tool: name },
        );
      }
      if (name === "write_todo") {
        return applyTodo(todoStore, args);
      }
      // The command-running tools. They execute a binary in the role's
      // workspace, so they are not read-only, but they do not change the
      // tree either: the verify role needs them to run the suite, the
      // typecheck and the environment probes. Their bodies are the same
      // functions the in-process catalog uses, so the allowlist rules
      // cannot drift between the two paths.
      if (isWorkspaceWritingTool(name)) {
        // The writing tools. The workspace seam confines every path to the
        // role's workspace and consults the policy gate, exactly as the
        // in-process path does; the body is the same function the catalog
        // uses, so the two cannot drift.
        switch (name) {
          case "write_file": {
            const path = stringArg(args, "path");
            const content = stringArg(args, "content");
            await workspace.writeFile(path, content);
            return { ok: true, path };
          }
          case "apply_patch": {
            const path = stringArg(args, "path");
            const patch = stringArg(args, "patch");
            await workspace.applyPatch({ from: path, to: path, diff: patch });
            return { ok: true, path };
          }
          case "edit_file": {
            return await editFileTool(workspace, args);
          }
          case "create_commit": {
            return await createCommitTool(workspace, args);
          }
        }
      }
      if (name === "append_audit") {
        return await appendAuditNote(scope, args);
      }
      if (name === "skill_run") {
        return await runSkill(scope, args);
      }
      if (isCommandTool(name)) {
        switch (name) {
          case "run_command":
            return await runCommandTool(workspace, args);
          case "run_tests":
            return await runTestsTool(workspace, args);
          case "run_typecheck":
            return await runTypecheckTool(workspace);
        }
      }
      if (!isReadOnlyTool(name)) {
        throw new BridgeScopeError(
          "RoleToolNotWired",
          `tool '${name}' is declared for the ${scope.role} role but this build of the ` +
            `bridge has no body for it yet; the carrier cutover for this role is incomplete`,
          { role: scope.role, tool: name },
        );
      }
    }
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
              "web_search is disabled by the policy gate (set l3sf.config.json policy.webSearch: true or L3SF_POLICY='{\"webSearch\":true}')",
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
        case "l3sf_refine": {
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
        case "l3sf_to_tickets": {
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

  // Validate the envelope against the role's own schema and write it where the
  // engine reads it. A validation failure names the failing field paths so the
  // model corrects inside its own loop instead of the engine re-prompting.
  // `append_audit`: the role's note into the ticket's `## Audit` trail,
  // through the engine's own writer. The bridge knows the ticket path (the
  // dispatch names it) and the role (the actor).
  async function appendAuditNote(
    scoped: DispatchScope,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const reason = stringArg(args, "reason");
    if (scoped.ticketPath === null) {
      return {
        ok: false,
        error: "NO_TICKET",
        message: "this dispatch is not about a ticket, so there is no audit trail to append to",
      };
    }
    const event: AuditEvent = {
      event_id: `evt-role-${randomUUID().slice(0, 8)}`,
      ticket_id: canonicalTicketId(scoped.ticketPath),
      event_type: "note",
      transition_id: "",
      from_state: "",
      to_state: "",
      actor_type: "agent",
      actor_id: scoped.role,
      operation_id: "append_audit",
      reason,
      evidence_refs: [],
      timestamp: new Date().toISOString(),
    };
    await appendAuditEventToTicketLocked(scoped.ticketPath, event);
    return { ok: true, event_id: event.event_id };
  }

  // `skill_run`: the only skill in scope is `l3sf-research`, and it runs as a
  // nested carrier dispatch in the same workspace. The research role has no
  // other entry point, so this is where research cuts over with refine.
  //
  // The carrier is imported lazily: it imports this module for the MCP
  // server's name, and a static import would be a cycle. At call time the
  // registry already holds this module, so the dynamic import resolves.
  async function runSkill(
    scoped: DispatchScope,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const name = stringArg(args, "name");
    if (name !== "l3sf-research") {
      throw new BridgeScopeError(
        "SkillNotSupported",
        `this bridge runs one skill, 'l3sf-research'; '${name}' is not one of them`,
        { role: scoped.role, skill: name },
      );
    }
    const input = (args["input"] ?? {}) as Record<string, unknown>;
    const l3sfHome = resolveL3sfHome().resolved;
    const rolePrompt = readRolePrompt("research", workspaceRoot, l3sfHome);
    if (rolePrompt === null) {
      throw new BridgeScopeError(
        "RolePromptMissing",
        `the research role prompt file could not be found under '${l3sfHome}'`,
        { role: scoped.role, skill: name },
      );
    }
    const invocation = renderSkillInvocation("research", input, scoped);
    const prompt = withInvocationUserTurn(rolePrompt, invocation);
    const { runOpencodeDispatch } = await import("../engine/opencode-carrier.ts");
    const result = await runOpencodeDispatch({
      role: "research",
      prompt,
      workspaceRoot,
      l3sfHome,
      threadId: `research-${scoped.role}-${randomUUID()}`,
      ticketPath: scoped.ticketPath,
    });
    const artifact = researchArtifactOf(result.envelope as unknown as Record<string, unknown>);
    if (artifact === undefined) {
      return {
        warnings: [
          "skill 'l3sf-research' produced no research artifact to return",
        ],
        envelope: result.envelope,
      };
    }
    return artifact;
  }

  // The research role's sink. The artifact is validated here, inside the
  // research agent's own loop, so a malformed artifact is a tool result the
  // agent corrects from rather than a failed refine dispatch. The artifact is
  // then wrapped in the synthetic envelope the native path produces, so both
  // carriers unwrap it the same way.
  function submitResearchArtifact(
    scoped: DispatchScope,
    args: Record<string, unknown>,
  ): unknown {
    if (scoped.envelopeOut === null) {
      throw new BridgeScopeError(
        "EnvelopeSinkMissing",
        `this dispatch has no envelope sink; L3SF_ENVELOPE_OUT must be set for ` +
          `'${scoped.role}' to submit an artifact`,
        { role: scoped.role },
      );
    }
    const parsed = ResearchArtifactSchema.safeParse(args);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => ({
        path: issue.path.join(".") || "(root)",
        message: issue.message,
      }));
      throw new BridgeScopeError(
        "InvalidEnvelope",
        `the research artifact failed validation at ` +
          `${issues.map((i) => i.path).join(", ")}; fix those fields and call ` +
          `${SUBMIT_RESEARCH_ARTIFACT_TOOL_NAME} again`,
        { role: scoped.role, issues },
      );
    }
    mkdirSync(dirname(scoped.envelopeOut), { recursive: true });
    writeFileSync(
      scoped.envelopeOut,
      `${JSON.stringify(researchArtifactEnvelope(parsed.data), null, 2)}\n`,
      "utf8",
    );
    return { ok: true, path: scoped.envelopeOut };
  }

  function submitEnvelope(
    scoped: DispatchScope,
    args: Record<string, unknown>,
  ): unknown {
    if (scoped.envelopeOut === null) {
      throw new BridgeScopeError(
        "EnvelopeSinkMissing",
        `this dispatch has no envelope sink; L3SF_ENVELOPE_OUT must be set for ` +
          `'${scoped.role}' to submit an envelope`,
        { role: scoped.role },
      );
    }
    const schema = envelopeSchemaFor(scoped.role);
    if (schema === undefined) {
      throw new BridgeScopeError(
        "EnvelopeSchemaMissing",
        `role '${scoped.role}' has no envelope schema in RoleEnvelopeSchema`,
        { role: scoped.role },
      );
    }
    const parsed = schema.safeParse(args);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => ({
        path: issue.path.join(".") || "(root)",
        message: issue.message,
      }));
      throw new BridgeScopeError(
        "InvalidEnvelope",
        `the ${scoped.role} envelope failed validation at ` +
          `${issues.map((i) => i.path).join(", ")}; fix those fields and call ` +
          `submit_envelope again`,
        { role: scoped.role, issues },
      );
    }
    // Triage's `body_quote` is a content check the schema cannot express: the
    // text must appear in the ticket. The engine enforces it after the dispatch
    // and pays a corrective re-dispatch when it misses; here the miss is a tool
    // result the model corrects from. A ticket the bridge cannot read leaves the
    // engine as the authority rather than blocking the dispatch.
    if (scoped.role === "triage" && scoped.ticketPath !== null) {
      const quote = (parsed.data as { triage_analysis?: { body_quote?: unknown } })
        .triage_analysis?.body_quote;
      if (typeof quote === "string") {
        const verdict = checkBodyQuote(quote, scoped.ticketPath);
        if (verdict !== null && !verdict.ok) {
          throw new BridgeScopeError(
            "BodyQuoteNotVerbatim",
            `triage_analysis.body_quote (${verdict.quoteLength} chars) is not ` +
              `present in the ticket at ${scoped.ticketPath}. Copy one full ` +
              `sentence from the ticket character-for-character and do not wrap ` +
              `it in quotation marks; then call submit_envelope again.`,
            {
              role: scoped.role,
              path: "triage_analysis.body_quote",
              quote_length: verdict.quoteLength,
              ticket_path: scoped.ticketPath,
            },
          );
        }
      }
    }
    mkdirSync(dirname(scoped.envelopeOut), { recursive: true });
    writeFileSync(scoped.envelopeOut, `${JSON.stringify(parsed.data, null, 2)}\n`, "utf8");
    return { ok: true, path: scoped.envelopeOut };
  }

  // Triage's `body_quote` check, against the ticket the dispatch names. Returns
  // null when the ticket cannot be read or parsed, so the engine's own check
  // stays the authority instead of the bridge blocking a dispatch.
  function checkBodyQuote(
    quote: string,
    ticketPath: string,
  ): { ok: true } | { ok: false; quoteLength: number } | null {
    let content: string;
    try {
      content = readFileSync(ticketPath, "utf8");
    } catch {
      return null;
    }
    let narrative: string;
    try {
      narrative = ticketNarrativeText(parseTicketContent(ticketPath, content));
    } catch {
      return null;
    }
    return isVerbatimQuote(quote, narrative)
      ? { ok: true }
      : { ok: false, quoteLength: quote.replace(/\s+/g, " ").trim().length };
  }

  // `write_todo` mutates session-local state only (ADR-0019): the store lives
  // in this process, so a role cannot leave a file behind with it.
  function applyTodo(store: TodoStore, args: Record<string, unknown>): string {
    const action = stringArg(args, "action");
    if (action !== "add" && action !== "start" && action !== "complete" && action !== "list") {
      throw new InvalidParamsError(
        `write_todo action must be one of add, start, complete, list; got '${action}'`,
        "action",
      );
    }
    const id = optionalStringArg(args, "id");
    const description = optionalStringArg(args, "description");
    return store.apply({
      action,
      ...(id !== undefined ? { id } : {}),
      ...(description !== undefined ? { description } : {}),
    });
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

// The tools that run a binary in the role's workspace. Not read-only (a
// process runs), but they leave the tree alone.
const COMMAND_TOOL_NAMES = ["run_command", "run_tests", "run_typecheck"] as const;

type CommandToolName = (typeof COMMAND_TOOL_NAMES)[number];

function isCommandTool(name: string): name is CommandToolName {
  return (COMMAND_TOOL_NAMES as readonly string[]).includes(name);
}

// The tools that write into the role's workspace. The workspace seam confines
// the path and consults the policy gate; the bridge adds no wider power than
// the in-process path has.
const WORKSPACE_WRITING_TOOL_NAMES = [
  "write_file",
  "apply_patch",
  "edit_file",
  "create_commit",
] as const;

type WorkspaceWritingToolName = (typeof WORKSPACE_WRITING_TOOL_NAMES)[number];

function isWorkspaceWritingTool(name: string): name is WorkspaceWritingToolName {
  return (WORKSPACE_WRITING_TOOL_NAMES as readonly string[]).includes(name);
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

// The invocation a skill receives, in the native path's shape: the ticket it
// is about, the state it runs in, and its typed input. The native path builds
// this in `lib/engine/langgraph/skill-executors.ts`; the bridge builds the
// same text so the role sees the same prompt on both carriers.
function renderSkillInvocation(
  role: string,
  input: Record<string, unknown>,
  scoped: DispatchScope,
): string {
  const ticketId = String(input["ticket_id"] ?? "unknown");
  const ticketPath =
    scoped.ticketPath ??
    (typeof input["ticket_path"] === "string"
      ? input["ticket_path"]
      : `ticket://${ticketId}`);
  const currentState = ticketStateOf(scoped.ticketPath) ?? "unknown";
  const payload = JSON.stringify(input, null, 2);
  return (
    `- ticket_path: ${ticketPath}\n` +
    `- current_state: ${currentState}\n\n` +
    `Skill invocation input (role '${role}'):\n${payload}`
  );
}

// The ticket's canonical state, read from the ticket file. `null` when the
// ticket cannot be read or parsed.
function ticketStateOf(ticketPath: string | null): string | null {
  if (ticketPath === null) return null;
  try {
    return parseTicketContent(ticketPath, readFileSync(ticketPath, "utf8")).status;
  } catch {
    return null;
  }
}

// Load a policy gate from `process.env.L3SF_POLICY` (a JSON-encoded
// `PolicyGateConfig`). Unlike the engine — which falls through to
// `allowAllGate` on missing config (the pre-ticket-12 default) — the
// MCP bridge defaults to `defaultPolicyGate({})` so `web_search` is
// opt-in by default. This matches the engine's documented opt-in
// posture (ADR-0017, `lib/engine/seams/policy-gate.ts:33`) and the
// bug report's expected behavior; the engine's fallback to
// `allowAllGate` is a separate, known gap (it predates the gate
// actually enforcing the `webSearch` field). Operators that want
// unrestricted MCP access set `L3SF_POLICY='{}'` explicitly.
function loadPolicyGateFromEnv(): PolicyGate {
  const raw = process.env["L3SF_POLICY"];
  if (raw === undefined || raw.length === 0) return defaultPolicyGate({});
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed === null || typeof parsed !== "object") return defaultPolicyGate({});
    return defaultPolicyGate(parsed as Parameters<typeof defaultPolicyGate>[0]);
  } catch {
    return defaultPolicyGate({});
  }
}
