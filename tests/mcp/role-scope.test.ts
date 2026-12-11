// Role-scoped MCP bridge (ADR-0030, ticket `corridor-2026-10-22/24`).
//
// The bridge was built for off-engine skill invocation: it advertises the
// read-only subset plus two spec-workflow tools and refuses everything else.
// A role dispatch on the opencode carrier needs the opposite — exactly the
// role's declared tools, an envelope sink that validates the role's own
// schema, and `write_todo` — so the envelope is a checked tool call instead of
// parsed text.
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  BridgeScopeError,
  SUBMIT_ENVELOPE_TOOL_NAME,
  createMcpServer,
  type JsonRpcResponse,
} from "../../lib/mcp/server.ts";
import { ROLE_TOOLING } from "../../lib/engine/role-tooling.ts";

function makeWorkspace(): string {
  return mkdtempSync(join(tmpdir(), "l3sf-role-scope-"));
}

function triageEnvelope(): Record<string, unknown> {
  return {
    operation_id: "op-1",
    ticket_id: "01",
    agent: "triage",
    status: "succeeded",
    proposed_state: "ready-to-refine",
    current_state_observed: "needs-triage",
    reason: "the ticket is a well-scoped feature",
    output_artifacts: [],
    evidence_refs: [],
    warnings: [],
    errors: [],
    created_at: "2026-10-22T00:00:00.000Z",
    kind: "triage",
    triage_analysis: {
      classification: {
        work_type: "feature",
        urgency: "medium",
        impact: "medium",
        dependencies: [],
        risks: [],
      },
      duplicate_analysis: {
        is_duplicate: false,
        candidate_ticket_ids: [],
        similarity_reason: "no candidate ticket covers static assets",
        recommended_action: "continue_investigation",
      },
      body_quote: "the app should serve static assets",
    },
  };
}

async function call(
  server: ReturnType<typeof createMcpServer>,
  name: string,
  args: Record<string, unknown> = {},
): Promise<JsonRpcResponse> {
  const response = await server.handleMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });
  assert.ok(response !== null);
  return response;
}

function textOf(response: JsonRpcResponse): string {
  const result = response.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
  return result.content.map((c) => c.text).join("\n");
}

function isError(response: JsonRpcResponse): boolean {
  const result = response.result as { isError?: boolean };
  return result.isError === true;
}

test("role scope: triage advertises its declared tools plus the envelope sink", () => {
  const dir = makeWorkspace();
  try {
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "triage",
      envelopeOut: join(dir, "envelope.json"),
    });
    const names = server.advertisedTools.map((t) => t.name).sort();
    const expected = [...ROLE_TOOLING.triage.tools, SUBMIT_ENVELOPE_TOOL_NAME].sort();
    assert.deepEqual(names, expected);
    assert.ok(!names.includes("create_commit"));
    assert.ok(!names.includes("run_tests"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: a tool outside the role's set is refused, not silently executed", async () => {
  const dir = makeWorkspace();
  try {
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "triage",
      envelopeOut: join(dir, "envelope.json"),
    });
    const response = await call(server, "create_commit", { message: "x" });
    assert.equal(isError(response), true);
    const payload = JSON.parse(textOf(response)) as { error: string; tool: string };
    assert.equal(payload.error, "ToolOutsideRoleScope");
    assert.equal(payload.tool, "create_commit");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: a valid envelope is validated and written to the sink", async () => {
  const dir = makeWorkspace();
  try {
    const envelopePath = join(dir, "nested", "envelope.json");
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "triage",
      envelopeOut: envelopePath,
    });
    const response = await call(server, SUBMIT_ENVELOPE_TOOL_NAME, triageEnvelope());
    assert.equal(isError(response), false);
    const written = JSON.parse(readFileSync(envelopePath, "utf8")) as Record<string, unknown>;
    assert.equal(written.kind, "triage");
    assert.equal(written.ticket_id, "01");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: an invalid envelope names the failing field path", async () => {
  const dir = makeWorkspace();
  try {
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "triage",
      envelopeOut: join(dir, "envelope.json"),
    });
    const broken = triageEnvelope();
    delete broken.reason;
    const response = await call(server, SUBMIT_ENVELOPE_TOOL_NAME, broken);
    assert.equal(isError(response), true);
    const payload = JSON.parse(textOf(response)) as {
      error: string;
      issues: Array<{ path: string }>;
    };
    assert.equal(payload.error, "InvalidEnvelope");
    assert.ok(payload.issues.some((issue) => issue.path === "reason"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: no envelope sink means no submit_envelope tool", () => {
  const dir = makeWorkspace();
  try {
    const server = createMcpServer({ workspaceRoot: dir, dispatchRole: "triage" });
    const names = server.advertisedTools.map((t) => t.name);
    assert.ok(!names.includes(SUBMIT_ENVELOPE_TOOL_NAME));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: an unknown role is refused at construction", () => {
  assert.throws(
    () => createMcpServer({ dispatchRole: "not-a-role" }),
    (err: unknown) => err instanceof BridgeScopeError && err.code === "UnknownRole",
  );
});

test("role scope: write_todo mutates no workspace file", async () => {
  const dir = makeWorkspace();
  try {
    writeFileSync(join(dir, "keep.txt"), "unchanged\n", "utf8");
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "triage",
      envelopeOut: join(dir, "envelope.json"),
    });
    const added = await call(server, "write_todo", { action: "add", description: "read the body" });
    assert.equal(isError(added), false);
    assert.match(textOf(added), /Added:/);
    const listed = await call(server, "write_todo", { action: "list" });
    assert.match(textOf(listed), /read the body/);
    assert.equal(readFileSync(join(dir, "keep.txt"), "utf8"), "unchanged\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The ticket the bridge checks `body_quote` against (corridor-2026-10-22/26).
function writeTicket(dir: string): string {
  const path = join(dir, "01-static-assets.md");
  writeFileSync(
    path,
    [
      "# 01: Static assets",
      "",
      "**What to build:** serve the todo app's static UI from `public/`.",
      "",
      "Status: needs-triage",
      "",
      "## Body",
      "",
      "The server serves `public/` at the site root.",
      "",
    ].join("\n"),
    "utf8",
  );
  return path;
}

test("role scope: a verbatim body_quote is accepted", async () => {
  const dir = makeWorkspace();
  try {
    const ticketPath = writeTicket(dir);
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "triage",
      envelopeOut: join(dir, "envelope.json"),
      ticketPath,
    });
    const envelope = triageEnvelope();
    (envelope.triage_analysis as { body_quote: string }).body_quote =
      "The server serves `public/` at the site root.";
    const response = await call(server, SUBMIT_ENVELOPE_TOOL_NAME, envelope);
    assert.equal(isError(response), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: a wrapped body_quote is rejected inside the model's loop", async () => {
  const dir = makeWorkspace();
  try {
    const ticketPath = writeTicket(dir);
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "triage",
      envelopeOut: join(dir, "envelope.json"),
      ticketPath,
    });
    const envelope = triageEnvelope();
    (envelope.triage_analysis as { body_quote: string }).body_quote =
      '"The server serves `public/` at the site root."';
    const response = await call(server, SUBMIT_ENVELOPE_TOOL_NAME, envelope);
    assert.equal(isError(response), true);
    const payload = JSON.parse(textOf(response)) as {
      error: string;
      path: string;
      ticket_path: string;
    };
    assert.equal(payload.error, "BodyQuoteNotVerbatim");
    assert.equal(payload.path, "triage_analysis.body_quote");
    assert.equal(payload.ticket_path, ticketPath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: without a ticket path the quote check is skipped", async () => {
  const dir = makeWorkspace();
  try {
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "triage",
      envelopeOut: join(dir, "envelope.json"),
    });
    const envelope = triageEnvelope();
    (envelope.triage_analysis as { body_quote: string }).body_quote =
      '"not in any ticket at all, but long enough"';
    const response = await call(server, SUBMIT_ENVELOPE_TOOL_NAME, envelope);
    assert.equal(isError(response), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: review advertises its read-only toolset plus the envelope sink", () => {
  const dir = makeWorkspace();
  try {
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "review",
      envelopeOut: join(dir, "envelope.json"),
    });
    const names = server.advertisedTools.map((t) => t.name).sort();
    const expected = [...ROLE_TOOLING.review.tools, SUBMIT_ENVELOPE_TOOL_NAME].sort();
    assert.deepEqual(names, expected);
    // Review must never reach a tool that writes to the tree or runs a command.
    for (const forbidden of ["shell", "run_command", "create_commit", "edit_file", "append_audit"]) {
      assert.ok(!names.includes(forbidden), `review must not be offered ${forbidden}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: verify advertises its toolset plus the envelope sink", () => {
  const dir = makeWorkspace();
  try {
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "verify",
      envelopeOut: join(dir, "envelope.json"),
    });
    const names = server.advertisedTools.map((t) => t.name).sort();
    const expected = [...ROLE_TOOLING.verify.tools, SUBMIT_ENVELOPE_TOOL_NAME].sort();
    assert.deepEqual(names, expected);
    for (const forbidden of ["shell", "edit_file", "append_audit"]) {
      assert.ok(!names.includes(forbidden), `verify must not be offered ${forbidden}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: the bridge runs a command the role's toolset allows", async () => {
  const dir = makeWorkspace();
  try {
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "verify",
      envelopeOut: join(dir, "envelope.json"),
    });
    const response = await call(server, "run_command", {
      command: "node",
      args: ["-e", "console.log(process.version)"],
    });
    assert.equal(isError(response), false);
    const result = response.result as { content: Array<{ type: string; text: string }> };
    const text = result.content.map((c) => c.text).join("\n");
    assert.match(text, /v\d+\./);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: the bridge refuses a binary outside the allowlist", async () => {
  const dir = makeWorkspace();
  try {
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "verify",
      envelopeOut: join(dir, "envelope.json"),
    });
    const response = await call(server, "run_command", { command: "uname", args: ["-s"] });
    assert.equal(isError(response), true);
    const text = textOf(response);
    assert.match(text, /uname/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: the bridge writes a file the role's toolset allows", async () => {
  const dir = makeWorkspace();
  try {
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "refine",
      envelopeOut: join(dir, "envelope.json"),
    });
    const response = await call(server, "write_file", {
      path: ".scratch/todo-app/spec.md",
      content: "# spec\n",
    });
    assert.equal(isError(response), false);
    assert.equal(readFileSync(join(dir, ".scratch/todo-app/spec.md"), "utf8"), "# spec\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: the bridge refuses a write outside the workspace", async () => {
  const dir = makeWorkspace();
  try {
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "refine",
      envelopeOut: join(dir, "envelope.json"),
    });
    const response = await call(server, "write_file", {
      path: "../escaped.md",
      content: "no\n",
    });
    assert.equal(isError(response), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: the bridge refuses a skill it does not run", async () => {
  const dir = makeWorkspace();
  try {
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "refine",
      envelopeOut: join(dir, "envelope.json"),
    });
    const response = await call(server, "skill_run", { name: "l3sf-not-a-skill" });
    assert.equal(isError(response), true);
    const payload = JSON.parse(textOf(response)) as { error: string };
    assert.equal(payload.error, "SkillNotSupported");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: the research role's sink takes the artifact, not an envelope", async () => {
  const dir = makeWorkspace();
  try {
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "research",
      envelopeOut: join(dir, "envelope.json"),
    });
    const names = server.advertisedTools.map((t) => t.name);
    assert.ok(names.includes("submit_research_artifact"));
    assert.ok(!names.includes("submit_envelope"));

    const response = await call(server, "submit_research_artifact", {
      ticket_id: "01",
      feature: "todo-app",
      external_dependencies: [],
      codebase_anchors: [],
      recommendations: [],
      adr_compliance: [],
    });
    assert.equal(isError(response), false);
    // The artifact is wrapped in the synthetic envelope the native path
    // produces, so both carriers unwrap it the same way.
    const written = JSON.parse(readFileSync(join(dir, "envelope.json"), "utf8")) as {
      kind: string;
      output_artifacts: Array<{ content: string }>;
    };
    assert.equal(written.kind, "refine");
    const artifact = JSON.parse(written.output_artifacts[0]?.content ?? "{}") as { ticket_id: string };
    assert.equal(artifact.ticket_id, "01");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: a malformed research artifact is rejected in the agent's loop", async () => {
  const dir = makeWorkspace();
  try {
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "research",
      envelopeOut: join(dir, "envelope.json"),
    });
    const response = await call(server, "submit_research_artifact", {
      ticket_id: "01",
      feature: "todo-app",
      external_dependencies: "not an array",
    });
    assert.equal(isError(response), true);
    const payload = JSON.parse(textOf(response)) as { error: string };
    assert.equal(payload.error, "InvalidEnvelope");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: the bridge commits what the role wrote", async () => {
  const dir = makeWorkspace();
  try {
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
    execFileSync("git", ["config", "user.name", "L3SF Test"], { cwd: dir });
    execFileSync("git", ["config", "user.email", "test@l3sf.invalid"], { cwd: dir });
    // A first commit, so the second one has a parent: `git diff-tree` reports
    // no files for a root commit, which would make the assertion vacuous.
    writeFileSync(join(dir, "README.md"), "# repo\n", "utf8");
    execFileSync("git", ["add", "-A"], { cwd: dir });
    execFileSync("git", ["commit", "-q", "-m", "chore: scaffold"], { cwd: dir });
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "implement",
      envelopeOut: join(dir, "envelope.json"),
    });
    await call(server, "write_file", { path: "src/server.ts", content: "export const x = 1;\n" });
    const response = await call(server, "create_commit", {
      message: "feat: add the server",
      paths: ["src/server.ts"],
    });
    assert.equal(isError(response), false);
    const result = JSON.parse(textOf(response)) as { sha: string; files: string[] };
    assert.match(result.sha, /^[0-9a-f]{40}$/);
    assert.deepEqual(result.files, ["src/server.ts"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: append_audit writes the role's note into the ticket", async () => {
  const dir = makeWorkspace();
  try {
    const ticketPath = writeTicket(dir);
    const server = createMcpServer({
      workspaceRoot: dir,
      dispatchRole: "implement",
      envelopeOut: join(dir, "envelope.json"),
      ticketPath,
    });
    const response = await call(server, "append_audit", { reason: "wrote the server" });
    assert.equal(isError(response), false);
    const ticket = readFileSync(ticketPath, "utf8");
    assert.match(ticket, /wrote the server/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("role scope: without a role the off-engine tool sets are unchanged", () => {
  const server = createMcpServer({ workspaceRoot: process.cwd() });
  const names = new Set(server.advertisedTools.map((t) => t.name));
  assert.ok(names.has("context7_query"));
  assert.ok(names.has("l3sf_refine"));
  assert.ok(!names.has("write_todo"));
  assert.ok(!names.has(SUBMIT_ENVELOPE_TOOL_NAME));
});
