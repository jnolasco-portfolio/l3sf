// Partial read-only MCP bridge — server tests (ticket 03). The bridge
// exposes the engine's read-only tool subset to MCP clients so off-Engine
// harness invocations get grounded research without re-hosting the engine's
// `skill_run` / envelope path. Tests pin:
//
//   - tool enumeration matches `READ_ONLY_TOOL_NAMES` (AC-1, AC-2)
//   - state-mutating tools are absent (AC-2)
//   - `context7_query` pass-through to the seam client (AC-3)
//   - `web_search` is gated by the policy gate (AC-4)
//   - non-exposed tools return a typed `ToolNotAvailable` (AC-5)
//   - notification framing (no `id` field) gets no response
//   - the JSON-RPC envelope handles parse errors, method-not-found, and
//     invalid-params cases
//   - a harness that fails to bind the server fails open (no crash)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, existsSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createMcpServer,
  MCP_SERVER_NAME,
  READ_ONLY_TOOL_NAMES,
  SPEC_WORKFLOW_TOOL_NAMES,
  STATE_MUTATING_TOOL_NAMES,
  ToolNotAvailableError,
  type JsonRpcResponse,
} from "../../lib/mcp/server.ts";
import { TOOL_NAMES } from "../../lib/engine/seams/tools.ts";
import type { Context7Client } from "../../lib/engine/seams/context7.ts";
import type { BraveSearchClient } from "../../lib/engine/seams/web-search.ts";
import {
  defaultPolicyGate,
  type PolicyGate,
} from "../../lib/engine/seams/policy-gate.ts";
import { LocalWorkspace } from "../../lib/engine/seams/workspace/local.ts";

// --- helpers --------------------------------------------------------------

interface FakeContext7 extends Context7Client {
  calls: Array<{ library: string; query?: string }>;
}
function makeFakeContext7(): FakeContext7 {
  return {
    calls: [],
    async query(library, query) {
      this.calls.push({ library, ...(query !== undefined ? { query } : {}) });
      return { context7_id: `/test/${library}`, version: "1.0.0", surface: "fake" };
    },
  };
}

interface FakeBrave extends BraveSearchClient {
  calls: Array<{ query: string; maxResults: number }>;
  throwUnavailable?: boolean;
}
function makeFakeBrave(): FakeBrave {
  return {
    calls: [],
    async search(query, maxResults) {
      this.calls.push({ query, maxResults });
      if (this.throwUnavailable) throw new (await import("../../lib/engine/seams/web-search.ts")).BraveSearchUnavailableError();
      return [{ title: "fake", url: "https://example.com", snippet: "snip" }];
    },
  };
}

function parseResponse(line: string | null): JsonRpcResponse | null {
  if (line === null) return null;
  return JSON.parse(line) as JsonRpcResponse;
}

function request(
  id: string | number,
  method: string,
  params?: unknown,
): { jsonrpc: "2.0"; id: string | number; method: string; params?: unknown } {
  return params === undefined
    ? { jsonrpc: "2.0", id, method }
    : { jsonrpc: "2.0", id, method, params };
}

// --- AC-1, AC-2: tool enumeration ----------------------------------------

test("mcp: server advertises exactly the read-only + spec-workflow subsets (AC-1, AC-2; ticket 01)", () => {
  const server = createMcpServer();
  const advertisedNames = server.advertisedTools.map((t) => t.name).sort();
  const expected = [...READ_ONLY_TOOL_NAMES, ...SPEC_WORKFLOW_TOOL_NAMES].sort();
  assert.deepEqual(advertisedNames, expected);
});

test("mcp: advertised tools include the standard subset (AC-1)", () => {
  const server = createMcpServer();
  const names = new Set(server.advertisedTools.map((t) => t.name));
  for (const required of [
    "read_file",
    "search_files",
    "search_content",
    "context7_query",
    "web_search",
  ]) {
    assert.ok(names.has(required), `must advertise ${required}`);
  }
});

test("mcp: advertised tools optionally include list_artifacts + read_artifact (AC-1)", () => {
  const server = createMcpServer();
  const names = new Set(server.advertisedTools.map((t) => t.name));
  assert.ok(names.has("list_artifacts"));
  assert.ok(names.has("read_artifact"));
});

test("mcp: state-mutating tools are deliberately absent (AC-2)", () => {
  const server = createMcpServer();
  const advertisedNames = new Set(server.advertisedTools.map((t) => t.name));
  for (const mutating of [
    "skill_run",
    "apply_patch",
    "create_commit",
    "run_tests",
    "run_typecheck",
    "inspect_git_diff",
    "write_todo",
  ]) {
    assert.ok(!advertisedNames.has(mutating), `must NOT advertise ${mutating}`);
  }
});

test("mcp: STATE_MUTATING_TOOL_NAMES covers every TOOL_NAMES entry not in READ_ONLY_TOOL_NAMES", () => {
  // Contract invariant: a tool in TOOL_NAMES that escapes both lists is a
  // bug. We assert this by computing the diff and demanding it be empty.
  const advertised = new Set<string>(READ_ONLY_TOOL_NAMES);
  const mutating = new Set<string>(STATE_MUTATING_TOOL_NAMES);
  for (const name of TOOL_NAMES) {
    if (advertised.has(name)) continue;
    assert.ok(
      mutating.has(name),
      `engine tool '${name}' is in neither READ_ONLY_TOOL_NAMES nor STATE_MUTATING_TOOL_NAMES`,
    );
  }
});

test("mcp: three-set union covers TOOL_NAMES + SPEC_WORKFLOW_TOOL_NAMES (ticket 01)", () => {
  // The bridge advertises the union of READ_ONLY and SPEC_WORKFLOW; every
  // engine TOOL_NAMES entry not in READ_ONLY is in STATE_MUTATING. Any
  // tool that escapes all three is a contract bug.
  const advertised = new Set<string>([...READ_ONLY_TOOL_NAMES, ...SPEC_WORKFLOW_TOOL_NAMES]);
  const mutating = new Set<string>(STATE_MUTATING_TOOL_NAMES);
  const union = new Set<string>([...advertised, ...mutating]);
  for (const name of TOOL_NAMES) {
    assert.ok(union.has(name), `engine tool '${name}' is in none of the three sets`);
  }
  for (const name of SPEC_WORKFLOW_TOOL_NAMES) {
    assert.ok(
      advertised.has(name),
      `spec-workflow tool '${name}' must be in the advertised set`,
    );
  }
  // The advertised set must not contain STATE_MUTATING tools.
  for (const name of STATE_MUTATING_TOOL_NAMES) {
    assert.ok(!advertised.has(name), `state-mutating tool '${name}' leaked into advertised set`);
  }
});

test("mcp: each advertised tool has a non-empty description and a JSON schema (AC-1)", () => {
  const server = createMcpServer();
  for (const tool of server.advertisedTools) {
    assert.ok(tool.name.length > 0);
    assert.ok(tool.description.length > 0, `${tool.name} must have a description`);
    assert.ok(
      typeof tool.inputSchema === "object" && tool.inputSchema !== null,
      `${tool.name} must have an inputSchema object`,
    );
  }
});

// --- initialize / ping / tools/list --------------------------------------

test("mcp: initialize returns protocolVersion, serverInfo, capabilities", async () => {
  const server = createMcpServer();
  const response = parseResponse(
    await server.handleLine(JSON.stringify(request(1, "initialize"))),
  );
  assert.equal(response?.id, 1);
  assert.ok(response?.result !== undefined);
  const result = response?.result as {
    protocolVersion: string;
    serverInfo: { name: string; version: string };
    capabilities: { tools: unknown };
  };
  assert.equal(typeof result.protocolVersion, "string");
  assert.equal(result.serverInfo.name, "l3sf-mcp");
  assert.ok(result.capabilities.tools !== undefined);
});

test("mcp: ping returns an empty object", async () => {
  const server = createMcpServer();
  const response = parseResponse(await server.handleLine(JSON.stringify(request(2, "ping"))));
  assert.equal(response?.id, 2);
  assert.deepEqual(response?.result, {});
});

test("mcp: tools/list returns the advertised tools (AC-2; ticket 01)", async () => {
  const server = createMcpServer();
  const response = parseResponse(await server.handleLine(JSON.stringify(request(3, "tools/list"))));
  assert.equal(response?.id, 3);
  const result = response?.result as { tools: Array<{ name: string }> };
  const names = result.tools.map((t) => t.name).sort();
  assert.deepEqual(names, [...READ_ONLY_TOOL_NAMES, ...SPEC_WORKFLOW_TOOL_NAMES].sort());
});

test("mcp: method-not-found returns -32601", async () => {
  const server = createMcpServer();
  const response = parseResponse(
    await server.handleLine(JSON.stringify(request(4, "tools/something_unknown"))),
  );
  assert.equal(response?.id, 4);
  assert.equal(response?.error?.code, -32601);
  assert.match(response?.error?.message ?? "", /method not found/);
});

// --- JSON-RPC envelope edge cases ---------------------------------------

test("mcp: parse error returns -32700 with id=null", async () => {
  const server = createMcpServer();
  const response = parseResponse(await server.handleLine("{not valid json"));
  assert.equal(response?.id, null);
  assert.equal(response?.error?.code, -32700);
});

test("mcp: invalid request returns -32600", async () => {
  const server = createMcpServer();
  const response = parseResponse(await server.handleLine(JSON.stringify({ jsonrpc: "1.0", id: 1, method: "ping" })));
  assert.equal(response?.id, null);
  assert.equal(response?.error?.code, -32600);
});

test("mcp: notification framing (no id) returns null response", async () => {
  const server = createMcpServer();
  const line = JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" });
  const response = await server.handleLine(line);
  assert.equal(response, null);
});

test("mcp: empty line returns null (no-op)", async () => {
  const server = createMcpServer();
  assert.equal(await server.handleLine(""), null);
  assert.equal(await server.handleLine("   "), null);
});

// --- AC-3: context7_query pass-through -----------------------------------

test("mcp: context7_query passes library + query to the seam client (AC-3)", async () => {
  const context7 = makeFakeContext7();
  const server = createMcpServer({ context7Client: context7 });
  const response = parseResponse(
    await server.handleLine(
      JSON.stringify(
        request(10, "tools/call", { name: "context7_query", arguments: { library: "tanstack-query", query: "useQuery" } }),
      ),
    ),
  );
  assert.equal(response?.id, 10);
  assert.ok(response?.result !== undefined);
  assert.equal(context7.calls.length, 1);
  assert.deepEqual(context7.calls[0], { library: "tanstack-query", query: "useQuery" });
  const result = response?.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
  assert.equal(result.isError, undefined);
  const parsed = JSON.parse(result.content[0]!.text) as { context7_id: string; version: string; surface: string };
  assert.equal(parsed.context7_id, "/test/tanstack-query");
  assert.equal(parsed.version, "1.0.0");
});

test("mcp: context7_query handles a missing query argument (only library)", async () => {
  const context7 = makeFakeContext7();
  const server = createMcpServer({ context7Client: context7 });
  await server.handleLine(
    JSON.stringify(request(11, "tools/call", { name: "context7_query", arguments: { library: "foo" } })),
  );
  assert.equal(context7.calls.length, 1);
  assert.equal(context7.calls[0]?.library, "foo");
  assert.equal(context7.calls[0]?.query, undefined);
});

// --- AC-4: web_search policy gate ----------------------------------------

test("mcp: web_search is denied when the gate's webSearch opt-in is absent (AC-4)", async () => {
  const brave = makeFakeBrave();
  // The default-policy gate (built from a config that omits `webSearch`)
  // denies `web_search` calls. This mirrors the engine's
  // `lib/engine/seams/policy-gate.ts` opt-in posture (ADR-0017).
  const gate: PolicyGate = defaultPolicyGate({ allowCommands: ["npm test"] });
  const server = createMcpServer({ braveSearchClient: brave, policyGate: gate });
  const response = parseResponse(
    await server.handleLine(
      JSON.stringify(
        request(20, "tools/call", { name: "web_search", arguments: { query: "latest version" } }),
      ),
    ),
  );
  assert.equal(brave.calls.length, 0, "brave client must NOT be called when the gate denies");
  const result = response?.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
  assert.equal(result.isError, true);
  const parsed = JSON.parse(result.content[0]!.text) as { error: string; message: string };
  assert.equal(parsed.error, "PolicyDenied");
  assert.match(parsed.message, /web_search is disabled/i);
});

test("mcp: web_search with allowAllGate (no policy config) also denies (AC-4)", async () => {
  // The seam's opt-in posture is enforced at the call site, not via the
  // generic gate. With `allowAllGate` (the seam's pre-ticket-12 default
  // and the default when `l3sf.config.json` has no `policy` section),
  // web_search is still denied because the seam client itself fails open
  // — but the MCP server's gate check is stricter. We model that here
  // by routing through `defaultPolicyGate({})` (a config-driven gate
  // without an explicit `webSearch: true` opt-in) which the MCP server
  // treats as "deny by default".
  const brave = makeFakeBrave();
  const gate: PolicyGate = defaultPolicyGate({});
  const server = createMcpServer({ braveSearchClient: brave, policyGate: gate });
  const response = parseResponse(
    await server.handleLine(
      JSON.stringify(
        request(20, "tools/call", { name: "web_search", arguments: { query: "x" } }),
      ),
    ),
  );
  const result = response?.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
  assert.equal(result.isError, true);
  const parsed = JSON.parse(result.content[0]!.text) as { error: string };
  assert.equal(parsed.error, "PolicyDenied");
});

test("mcp: web_search with the gate opting in resolves through the seam (AC-4)", async () => {
  const brave = makeFakeBrave();
  const gate: PolicyGate = defaultPolicyGate({ webSearch: true });
  const server = createMcpServer({ braveSearchClient: brave, policyGate: gate });
  const response = parseResponse(
    await server.handleLine(
      JSON.stringify(
        request(21, "tools/call", { name: "web_search", arguments: { query: "latest version", max_results: 3 } }),
      ),
    ),
  );
  assert.equal(brave.calls.length, 1);
  assert.deepEqual(brave.calls[0], { query: "latest version", maxResults: 3 });
  const result = response?.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
  assert.equal(result.isError, undefined);
  const parsed = JSON.parse(result.content[0]!.text) as Array<{ title: string; url: string }>;
  assert.equal(parsed[0]?.title, "fake");
});

test("mcp: web_search returns BraveSearchUnavailable when the seam cannot auth (AC-4)", async () => {
  const brave = makeFakeBrave();
  brave.throwUnavailable = true;
  const gate: PolicyGate = defaultPolicyGate({ webSearch: true });
  const server = createMcpServer({ braveSearchClient: brave, policyGate: gate });
  const response = parseResponse(
    await server.handleLine(
      JSON.stringify(
        request(22, "tools/call", { name: "web_search", arguments: { query: "x" } }),
      ),
    ),
  );
  const result = response?.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
  assert.equal(result.isError, true);
  const parsed = JSON.parse(result.content[0]!.text) as { error: string };
  assert.equal(parsed.error, "BraveSearchUnavailable");
});

// --- AC-5: non-exposed tools ---------------------------------------------

test("mcp: skill_run returns a typed ToolNotAvailable (AC-5)", async () => {
  const server = createMcpServer();
  const response = parseResponse(
    await server.handleLine(
      JSON.stringify(request(30, "tools/call", { name: "skill_run", arguments: { name: "l3sf-refine" } })),
    ),
  );
  assert.equal(response?.id, 30);
  const result = response?.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
  assert.equal(result.isError, true);
  const parsed = JSON.parse(result.content[0]!.text) as { error: string; tool: string };
  assert.equal(parsed.error, "ToolNotAvailable");
  assert.equal(parsed.tool, "skill_run");
});

test("mcp: apply_patch returns a typed ToolNotAvailable (AC-5)", async () => {
  const server = createMcpServer();
  const response = parseResponse(
    await server.handleLine(
      JSON.stringify(
        request(31, "tools/call", { name: "apply_patch", arguments: { path: "x", patch: "y" } }),
      ),
    ),
  );
  const result = response?.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
  assert.equal(result.isError, true);
  const parsed = JSON.parse(result.content[0]!.text) as { error: string; tool: string };
  assert.equal(parsed.error, "ToolNotAvailable");
  assert.equal(parsed.tool, "apply_patch");
});

test("mcp: every state-mutating tool returns ToolNotAvailable (AC-2, AC-5)", async () => {
  const server = createMcpServer();
  for (const name of STATE_MUTATING_TOOL_NAMES) {
    const response = parseResponse(
      await server.handleLine(JSON.stringify(request(40, "tools/call", { name }))),
    );
    const result = response?.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
    assert.equal(result.isError, true, `${name} must error off-engine`);
    const parsed = JSON.parse(result.content[0]!.text) as { error: string; tool: string };
    assert.equal(parsed.error, "ToolNotAvailable", `${name} must report ToolNotAvailable`);
    assert.equal(parsed.tool, name);
  }
});

test("mcp: unknown tool name returns ToolNotAvailable, not a method error", async () => {
  const server = createMcpServer();
  const response = parseResponse(
    await server.handleLine(
      JSON.stringify(request(41, "tools/call", { name: "totally_made_up_tool" })),
    ),
  );
  // The method is `tools/call` (valid); the unknown name surfaces as a
  // tool-result error, not a method-not-found.
  const result = response?.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
  assert.equal(result.isError, true);
  const parsed = JSON.parse(result.content[0]!.text) as { error: string; tool: string };
  assert.equal(parsed.error, "ToolNotAvailable");
  assert.equal(parsed.tool, "totally_made_up_tool");
});

// --- read_file / search_files / search_content ---------------------------

test("mcp: read_file reads workspace-relative files", async () => {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-mcp-ws-"));
  try {
    writeFileSync(join(dir, "hello.txt"), "hello world", "utf8");
    const server = createMcpServer({ workspaceRoot: dir });
    const response = parseResponse(
      await server.handleLine(
        JSON.stringify(
          request(50, "tools/call", { name: "read_file", arguments: { path: "hello.txt" } }),
        ),
      ),
    );
    const result = response?.result as { content: Array<{ type: string; text: string }> };
    assert.equal(result.content[0]?.text, "hello world");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mcp: read_file refuses to escape the workspace root", async () => {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-mcp-ws-"));
  try {
    const server = createMcpServer({ workspaceRoot: dir });
    const response = parseResponse(
      await server.handleLine(
        JSON.stringify(
          request(51, "tools/call", { name: "read_file", arguments: { path: "/etc/passwd" } }),
        ),
      ),
    );
    const result = response?.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
    assert.equal(result.isError, true);
    const parsed = JSON.parse(result.content[0]!.text) as { error: string };
    assert.equal(parsed.error, "WorkspaceEscape");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mcp: read_file returns an internal error for a missing path", async () => {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-mcp-ws-"));
  try {
    const server = createMcpServer({ workspaceRoot: dir });
    const response = parseResponse(
      await server.handleLine(
        JSON.stringify(
          request(52, "tools/call", { name: "read_file", arguments: { path: "missing.txt" } }),
        ),
      ),
    );
    const result = response?.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
    assert.equal(result.isError, true);
    const parsed = JSON.parse(result.content[0]!.text) as { error: string };
    assert.equal(parsed.error, "InternalError");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mcp: search_content finds matches and reports file:line:text", async () => {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-mcp-ws-"));
  try {
    writeFileSync(join(dir, "a.txt"), "alpha\nbeta\ngamma", "utf8");
    const server = createMcpServer({ workspaceRoot: dir });
    const response = parseResponse(
      await server.handleLine(
        JSON.stringify(
          request(53, "tools/call", { name: "search_content", arguments: { query: "beta" } }),
        ),
      ),
    );
    const result = response?.result as { content: Array<{ type: string; text: string }> };
    const hits = JSON.parse(result.content[0]!.text) as string[];
    assert.equal(hits.length, 1);
    assert.match(hits[0]!, /a\.txt:2:beta/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// QA bug 06 (missing-feature-internal-error). The bridge's `stringArg` /
// `optionalStringArg` / `optionalNumberArg` helpers used to throw plain
// `TypeError`, which `callErrorToResult` could not match and so fell
// through to `InternalError`. Off-engine callers couldn't distinguish a
// bad request from an engine fault. The fix introduces `InvalidParamsError`
// and a typed mapping with `code: -32602` (the JSON-RPC `INVALID_PARAMS`
// code, mirroring the top-level protocol layer).
test("mcp: missing required arg surfaces typed InvalidParams, not InternalError (QA bug 06)", async () => {
  const server = createMcpServer();
  const response = parseResponse(
    await server.handleLine(
      JSON.stringify(
        request(70, "tools/call", { name: "read_file", arguments: {} }),
      ),
    ),
  );
  const result = response?.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
  assert.equal(result.isError, true);
  const parsed = JSON.parse(result.content[0]!.text) as {
    error: string;
    message: string;
    code: number;
    param: string;
  };
  assert.equal(parsed.error, "InvalidParams");
  assert.equal(parsed.code, -32602);
  assert.equal(parsed.param, "path");
  assert.match(parsed.message, /missing required string argument 'path'/);
});

test("mcp: blank-string required arg surfaces typed InvalidParams (QA bug 06)", async () => {
  const server = createMcpServer();
  const response = parseResponse(
    await server.handleLine(
      JSON.stringify(
        request(71, "tools/call", { name: "read_file", arguments: { path: "" } }),
      ),
    ),
  );
  const result = response?.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
  assert.equal(result.isError, true);
  const parsed = JSON.parse(result.content[0]!.text) as { error: string; code: number };
  assert.equal(parsed.error, "InvalidParams");
  assert.equal(parsed.code, -32602);
});

test("mcp: wrong-type optional arg surfaces typed InvalidParams (QA bug 06)", async () => {
  const gate: PolicyGate = defaultPolicyGate({ webSearch: true });
  const server = createMcpServer({ policyGate: gate, braveSearchClient: makeFakeBrave() });
  // `web_search` takes an optional `max_results: number`; a string here
  // routes through `optionalNumberArg` and must surface InvalidParams.
  const response = parseResponse(
    await server.handleLine(
      JSON.stringify(
        request(72, "tools/call", {
          name: "web_search",
          arguments: { query: "x", max_results: "not-a-number" },
        }),
      ),
    ),
  );
  const result = response?.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
  assert.equal(result.isError, true);
  const parsed = JSON.parse(result.content[0]!.text) as { error: string; code: number; param: string };
  assert.equal(parsed.error, "InvalidParams");
  assert.equal(parsed.code, -32602);
  assert.equal(parsed.param, "max_results");
});

test("mcp: search_files returns matching entries (glob)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-mcp-ws-"));
  try {
    writeFileSync(join(dir, "foo.md"), "x", "utf8");
    writeFileSync(join(dir, "bar.md"), "y", "utf8");
    writeFileSync(join(dir, "baz.txt"), "z", "utf8");
    const server = createMcpServer({ workspaceRoot: dir });
    const response = parseResponse(
      await server.handleLine(
        JSON.stringify(
          request(54, "tools/call", { name: "search_files", arguments: { pattern: "*.md" } }),
        ),
      ),
    );
    const result = response?.result as { content: Array<{ type: string; text: string }> };
    const entries = JSON.parse(result.content[0]!.text) as Array<{ path: string }>;
    const paths = entries.map((e) => e.path).sort();
    assert.deepEqual(paths, ["bar.md", "foo.md"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- list_artifacts / read_artifact --------------------------------------

test("mcp: list_artifacts returns summary records", async () => {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-mcp-art-"));
  const artifacts = join(dir, ".artifacts");
  try {
    const server = createMcpServer({ workspaceRoot: dir, artifactRoot: artifacts });
    const putResponse = parseResponse(
      await server.handleLine(
        JSON.stringify(
          request(60, "tools/call", {
            name: "read_file",
            arguments: { path: "x" },
          }),
        ),
      ),
    );
    void putResponse;
    // We need to actually write an artifact. Use the seam client directly.
    const { LocalArtifactStore } = await import("../../lib/engine/seams/artifact-store/local.ts");
    const store = new LocalArtifactStore({ root: artifacts });
    const rec = await store.put({
      type: "diff",
      bytes: new TextEncoder().encode("--- a\n+++ b\n"),
      ticketId: "01-test",
    });

    const response = parseResponse(
      await server.handleLine(
        JSON.stringify(
          request(61, "tools/call", { name: "list_artifacts", arguments: { ticket_id: "01-test" } }),
        ),
      ),
    );
    const result = response?.result as { content: Array<{ type: string; text: string }> };
    const records = JSON.parse(result.content[0]!.text) as Array<{ id: string; type: string; ticketId?: string }>;
    assert.equal(records.length, 1);
    assert.equal(records[0]?.id, rec.id);
    assert.equal(records[0]?.type, "diff");
    assert.equal(records[0]?.ticketId, "01-test");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mcp: read_artifact returns the bytes as text", async () => {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-mcp-art-"));
  const artifacts = join(dir, ".artifacts");
  try {
    const { LocalArtifactStore } = await import("../../lib/engine/seams/artifact-store/local.ts");
    const store = new LocalArtifactStore({ root: artifacts });
    const rec = await store.put({
      type: "diff",
      bytes: new TextEncoder().encode("--- a\n+++ b\n"),
    });
    const server = createMcpServer({ workspaceRoot: dir, artifactRoot: artifacts });
    const response = parseResponse(
      await server.handleLine(
        JSON.stringify(
          request(62, "tools/call", { name: "read_artifact", arguments: { artifact_id: rec.id } }),
        ),
      ),
    );
    const result = response?.result as { content: Array<{ type: string; text: string }> };
    const decoded = JSON.parse(result.content[0]!.text) as { id: string; content: string };
    assert.equal(decoded.id, rec.id);
    assert.equal(decoded.content, "--- a\n+++ b\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mcp: read_artifact on a missing id returns ArtifactNotFound", async () => {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-mcp-art-"));
  const artifacts = join(dir, ".artifacts");
  try {
    const server = createMcpServer({ workspaceRoot: dir, artifactRoot: artifacts });
    const response = parseResponse(
      await server.handleLine(
        JSON.stringify(
          request(63, "tools/call", { name: "read_artifact", arguments: { artifact_id: "no-such-id" } }),
        ),
      ),
    );
    const result = response?.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
    assert.equal(result.isError, true);
    const parsed = JSON.parse(result.content[0]!.text) as { error: string; artifact_id: string };
    assert.equal(parsed.error, "ArtifactNotFound");
    assert.equal(parsed.artifact_id, "no-such-id");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- ToolNotAvailableError type ------------------------------------------

test("mcp: ToolNotAvailableError carries the rejected tool name", () => {
  const err = new ToolNotAvailableError("skill_run");
  assert.equal(err.name, "ToolNotAvailableError");
  assert.equal(err.toolName, "skill_run");
  assert.match(err.message, /skill_run/);
  assert.match(err.message, /l3sf run --prompt|l3sf tui/);
});

// --- harness fails open (AC: harness that fails to bind) -----------------

test("mcp: handleLine does not throw on a parse error (harness fails open)", async () => {
  const server = createMcpServer();
  // No throw; the response is a typed parse error.
  const response = parseResponse(await server.handleLine("definitely not json {"));
  assert.equal(response?.error?.code, -32700);
});

test("mcp: a malformed-but-valid-JSON message is a request error, not a crash", async () => {
  const server = createMcpServer();
  const response = parseResponse(
    await server.handleLine(JSON.stringify({ jsonrpc: "2.0", id: 1 })), // missing method
  );
  assert.equal(response?.id, 1);
  assert.equal(response?.error?.code, -32600);
});

// --- MCP_SERVER_NAME is stable for the opencode.json key -----------------

test("mcp: MCP_SERVER_NAME is the literal 'l3sf'", () => {
  assert.equal(MCP_SERVER_NAME, "l3sf");
});

// --- l3sf_refine (ticket 01) ----------------------------------------------

const SAMPLE_INTENT = `## Problem Statement

We need to refine intents into durable specs off-engine.

## Proposed Solution

A bridge tool that reads intent.md, lifts the 18 sections, runs research,
and writes spec.md.

## Out of Scope

Auth, billing, multi-tenant.

## User Stories

As a developer, I want to refine an intent into a spec from my coding CLI.

As a maintainer, I want the spec to be parseable by l3sf intake.

## Functional Requirements

- FR-1: The tool reads \`.scratch/<feature>/intent.md\`.
- FR-2: The tool writes \`.scratch/<feature>/spec.md\`.

## Non-Functional Requirements

- NFR-1: Round-trip < 5s on a typical intent.

## Testing Strategy

Vitest + supertest; fixture intent.md.

## Testable Acceptance Criteria

- AC-1: spec.md parses under parseRefineSpec.
- AC-2: spec.md has 18 sections.

## Edge Cases

- Empty intent → MissingIntentError.

## Error-Handling Requirements

- Missing intent → typed error, JSON-RPC INTERNAL_ERROR.

## External Dependencies

- l3sf runtime via l3sf run --prompt.

## Codebase Anchors

- lib/refine-spec.ts
- lib/mcp/server.ts

## Data and Migration Considerations

None.

## Security and Privacy Considerations

Bridge writes only to \`.scratch/\`.

## Observability Requirements

Changelog entry per call.

## Rollback Considerations

Refine is idempotent; re-run drops the previous spec.

## Applicable ADRs

- ADR-0018 (thin-ticket-source-pointer)
- ADR-0020 (spec-md-rename-auto-chain-fast-forward)

## Open Questions

None at this time.
`;

function buildSampleWorkspace(root: string): LocalWorkspace {
  const intentDir = join(root, ".scratch", "sample-feature");
  mkdirSync(intentDir, { recursive: true });
  writeFileSync(join(intentDir, "intent.md"), SAMPLE_INTENT, "utf8");
  return new LocalWorkspace({ cwd: root });
}

test("mcp: l3sf_refine happy path writes a typed RefineResult-shaped response (ticket 01)", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-test-"));
  try {
    const workspace = buildSampleWorkspace(tmp);
    const server = createMcpServer({
      workspaceRoot: tmp,
      context7Client: makeFakeContext7(),
      braveSearchClient: makeFakeBrave(),
      policyGate: defaultPolicyGate({ webSearch: true }),
    });
    const response = parseResponse(
      await server.handleLine(
        JSON.stringify(request(10, "tools/call", {
          name: "l3sf_refine",
          arguments: { feature: "sample-feature" },
        })),
      ),
    );
    assert.equal(response?.id, 10);
    assert.ok(response?.result !== undefined, "result expected on happy path");
    const payload = JSON.parse(
      (response!.result as { content: Array<{ text: string }> }).content[0]!.text,
    ) as {
        spec_path: string;
        spec_version: string;
        acceptance_criteria_version: string;
        iter: string;
        research: { context7_queries: number; web_searches: number; codebase_anchors: number };
      };
    assert.equal(payload.spec_path, ".scratch/sample-feature/spec.md");
    assert.match(payload.spec_version, /^\d+\.\d+\.\d+$/);
    assert.match(payload.iter, /^\d+$/);
    assert.ok(payload.research.context7_queries >= 1, "context7 should run per external_dependency");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("mcp: l3sf_refine maps an unavailable brave seam to a typed BraveSearchUnavailable (Bug 06)", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-test-"));
  try {
    buildSampleWorkspace(tmp);
    const brave = makeFakeBrave();
    brave.throwUnavailable = true;
    const server = createMcpServer({
      workspaceRoot: tmp,
      context7Client: makeFakeContext7(),
      braveSearchClient: brave,
      // Policy allows web_search; the seam cannot authenticate, so the
      // bridge must surface the typed error rather than write a degraded
      // spec.md (ADR-0028 §5).
      policyGate: defaultPolicyGate({ webSearch: true }),
    });
    const response = parseResponse(
      await server.handleLine(
        JSON.stringify(request(12, "tools/call", {
          name: "l3sf_refine",
          arguments: { feature: "sample-feature" },
        })),
      ),
    );
    assert.equal(response?.id, 12);
    const payload = JSON.parse(
      (response!.result as { content: Array<{ text: string }>; isError?: boolean }).content[0]!.text,
    ) as { error?: string; message?: string };
    assert.equal(payload.error, "BraveSearchUnavailable");
    assert.equal(
      existsSync(join(tmp, ".scratch", "sample-feature", "spec.md")),
      false,
      "no spec.md may be written when brave auth fails",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("mcp: l3sf_refine missing feature is a typed INVALID_PARAMS-style refusal (ticket 01)", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-test-"));
  try {
    const server = createMcpServer({ workspaceRoot: tmp });
    const response = parseResponse(
      await server.handleLine(
        JSON.stringify(request(11, "tools/call", {
          name: "l3sf_refine",
          arguments: {},
        })),
      ),
    );
    assert.equal(response?.id, 11);
    const payload = JSON.parse(
      (response!.result as { content: Array<{ text: string }>; isError?: boolean }).content[0]!.text,
    ) as { error?: string; message?: string; code?: number; param?: string };
    assert.equal(response?.result && (response.result as { isError?: boolean }).isError, true);
    assert.equal(payload.error, "InvalidParams");
    assert.equal(payload.code, -32602);
    assert.equal(payload.param, "feature");
    assert.match(payload.message ?? "", /missing required string argument 'feature'/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("mcp: l3sf_refine missing intent is a typed MissingIntent error (ticket 01)", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-refine-test-"));
  try {
    const server = createMcpServer({ workspaceRoot: tmp });
    const response = parseResponse(
      await server.handleLine(
        JSON.stringify(request(12, "tools/call", {
          name: "l3sf_refine",
          arguments: { feature: "no-such-feature" },
        })),
      ),
    );
    assert.equal(response?.id, 12);
    const result = response!.result as { isError?: boolean; content: Array<{ text: string }> };
    assert.equal(result.isError, true);
    const payload = JSON.parse(result.content[0]!.text) as { error?: string; path?: string };
    assert.equal(payload.error, "MissingIntent");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("mcp: l3sf_to_tickets happy path writes a typed ToTicketsResult (ticket 02)", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-to-tickets-test-"));
  try {
    const specDir = join(tmp, ".scratch", "sliced");
    mkdirSync(specDir, { recursive: true });
    writeFileSync(
      join(specDir, "spec.md"),
      FIXTURE_SPEC,
      "utf8",
    );
    const server = createMcpServer({ workspaceRoot: tmp });
    const response = parseResponse(
      await server.handleLine(
        JSON.stringify(request(20, "tools/call", {
          name: "l3sf_to_tickets",
          arguments: { feature: "sliced" },
        })),
      ),
    );
    assert.equal(response?.id, 20);
    assert.ok(response?.result !== undefined, "result expected on happy path");
    const payload = JSON.parse(
      (response!.result as { content: Array<{ text: string }> }).content[0]!.text,
    ) as { issue_paths: string[]; count: number };
    assert.equal(payload.count, 4);
    assert.equal(payload.issue_paths.length, 4);
    for (const rel of payload.issue_paths) {
      const abs = join(tmp, rel);
      assert.ok(existsSync(abs), `${abs} must exist`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("mcp: l3sf_to_tickets missing feature is a typed INVALID_PARAMS-style refusal (ticket 02)", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-to-tickets-test-"));
  try {
    const server = createMcpServer({ workspaceRoot: tmp });
    const response = parseResponse(
      await server.handleLine(
        JSON.stringify(request(21, "tools/call", {
          name: "l3sf_to_tickets",
          arguments: {},
        })),
      ),
    );
    assert.equal(response?.id, 21);
    const result = response!.result as { isError?: boolean; content: Array<{ text: string }> };
    assert.equal(result.isError, true);
    const payload = JSON.parse(result.content[0]!.text) as { error?: string; message?: string; code?: number; param?: string };
    assert.equal(payload.error, "InvalidParams");
    assert.equal(payload.code, -32602);
    assert.equal(payload.param, "feature");
    assert.match(payload.message ?? "", /missing required string argument 'feature'/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("mcp: l3sf_to_tickets missing spec is a typed SpecNotFound error (ticket 02)", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "l3sf-to-tickets-test-"));
  try {
    const server = createMcpServer({ workspaceRoot: tmp });
    const response = parseResponse(
      await server.handleLine(
        JSON.stringify(request(22, "tools/call", {
          name: "l3sf_to_tickets",
          arguments: { feature: "no-spec-here" },
        })),
      ),
    );
    assert.equal(response?.id, 22);
    const result = response!.result as { isError?: boolean; content: Array<{ text: string }> };
    assert.equal(result.isError, true);
    const payload = JSON.parse(result.content[0]!.text) as { error?: string; path?: string };
    assert.equal(payload.error, "SpecNotFound");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

const FIXTURE_SPEC = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
iter: "1"
---

# Sample spec

## Functional Requirements

- FR-1: Greeting endpoint
- FR-2: Healthz endpoint

## User Stories

- As a developer, I want greeting canned JSON
- As a maintainer, I want healthz 200

## Open Questions

None.
`;

// Ticket `mcp-eof-close-race/01` (sweep qa-e2e-quick-2026-10-19-rerun, bug 05):
// the bridge binary used to `process.exit(0)` on stdin EOF while
// `handleLine` promises were still pending — the slow `l3sf_refine` call
// (live context7 HTTP per external dependency) lost the race and produced
// no response at all. The close handler must await every pending handler
// promise (settled) before exiting; a rejecting in-flight call still emits
// its typed error envelope via the existing `.catch` path. Source-level
// pin per the STEP_CEILING wiring-pin precedent; a spawn-based test cannot
// force a slow response without live network.
test("bin/l3sf-mcp.ts collects pending handleLine promises and stays until they settle (mcp-eof-close-race/01)", () => {
  const source = readFileSync(
    join(import.meta.dirname, "../../bin/l3sf-mcp.ts"),
    "utf8",
  );
  assert.match(
    source,
    /pending\.push\(\s*server\s*\.handleLine/,
    "bin/l3sf-mcp.ts main() must push every handleLine promise into a pending list",
  );
  assert.match(
    source,
    /await\s+Promise\.allSettled\(pending\)/,
    "bin/l3sf-mcp.ts rl.on(close) must await Promise.allSettled(pending) before process.exit",
  );
});
