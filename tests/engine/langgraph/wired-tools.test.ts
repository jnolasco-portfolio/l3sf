// Wiring tests: role tool binding (bindRoleTools), subgraph
// option plumbing (toolDeps / policyGate), and an end-to-end subgraph
// run over wired tools. Mirrors tests/engine/langgraph/triage.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bindRoleTools } from "../../../lib/engine/langgraph/role-tools.ts";
import { buildTriageSubgraph } from "../../../lib/engine/langgraph/subgraphs/triage.ts";
import {
  wiredToolCatalog,
  type Context7QueryResult,
  type ToolDeps,
  type WebSearchToolResult,
} from "../../../lib/engine/seams/tools.ts";
import { LocalWorkspace } from "../../../lib/engine/seams/workspace/local.ts";
import { LocalArtifactStore } from "../../../lib/engine/seams/artifact-store/local.ts";
import { loadSkill } from "../../../lib/engine/seams/skill-registry.ts";
import { TodoStore } from "../../../lib/engine/seams/todo-store.ts";
import {
  Context7NotFoundError,
  Context7UnauthenticatedError,
  Context7UnavailableError,
  type Context7Client,
  type Context7Library,
} from "../../../lib/engine/seams/context7.ts";
import {
  BraveSearchUnavailableError,
  type BraveSearchClient,
  type BraveSearchResult,
} from "../../../lib/engine/seams/web-search.ts";
import { HttpBraveSearchClient } from "../../../lib/engine/seams/web-search.ts";
import { ROLE_TOOLING } from "../../../lib/engine/langgraph/role-tools.ts";
import { defaultPolicyGate } from "../../../lib/engine/seams/policy-gate.ts";
import type { Envelope } from "../../../lib/engine/envelope.ts";
import { TriageAnalysisSchema } from "../../../lib/engine/envelope.ts";

const VALID_TRIAGE_ENVELOPE = {
  operation_id: "op-wired-1",
  ticket_id: ".scratch/wired/issues/01.md",
  agent: "dsf-triage",
  status: "succeeded",
  proposed_state: "ready-to-spec",
  current_state_observed: "needs-triage",
  reason: "valid request: dispatch verb slice, in scope, ready to specify",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2026-09-18T12:00:00Z",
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
      similarity_reason: "no similar ticket covers this end-to-end dispatch slice",
      recommended_action: "continue_investigation",
    },
    body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
  },
};

function envelopeJson(overrides: Partial<typeof VALID_TRIAGE_ENVELOPE> = {}): string {
  return JSON.stringify({ ...VALID_TRIAGE_ENVELOPE, ...overrides });
}

function makeQueueModel(texts: readonly string[]) {
  const calls: string[] = [];
  const model = {
    specificationVersion: "v4" as const,
    provider: "stub-queue",
    modelId: "stub/queue",
    supportedUrls: {},
    generateId: () => "stub-id",
    async doGenerate() {
      const text = calls.length < texts.length ? texts[calls.length]! : texts[texts.length - 1]!;
      calls.push(text);
      return { content: [{ type: "text", text }], finishReason: { unified: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] };
    },
  } as unknown as any;
  return { model, calls };
}

function makeDeps(root: string): ToolDeps {
  return {
    workspace: new LocalWorkspace({ cwd: root }),
    artifactStore: new LocalArtifactStore({ root: join(root, ".artifacts") }),
    skills: { loadSkill },
    todoStore: new TodoStore(),
  };
}

function makeTempGitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsf-wired-subgraph-"));
  execSync("git init -q", { cwd: dir });
  execSync('git config user.name "DSF Test"', { cwd: dir });
  execSync('git config user.email "dsf-test@example.com"', { cwd: dir });
  writeFileSync(join(dir, "README.md"), "hello\n", "utf8");
  execSync("git add -A && git commit -qm init", { cwd: dir });
  return dir;
}

// bindRoleTools ↔ the per-role RoleTooling maps (both derived from the
// same schema literals — pinning that the map wiring is correct). ADR-0019
// adds `write_todo` to the multi-step roles bound here. The 2026-10-10
// triage-hallucination fix (F1) extends this to triage — its 4-step
// procedure (read body → scan duplicates → classify → verify quote) is
// tracked via write_todo so the agent cannot silently skip the read step.
// The implement and review sets carry `context7_query` since the
// implement-review-context7-query spec (commit b82ed6b) expanded both
// role maps for library grounding. The four-tool triage set is the
// supported surface; production observation
// (2026-10-10) shows Ornith-1.5-35B, Anthropic, and OpenAI routes emit
// structured tool_calls under the 8 KB role prompt. The Qwen3.6-35B Q4_XS
// route degrades to text-form tool calls and relies on the corrective retry.
// Research binds `write_todo` too but is a sub-skill reached via
// `skill_run`, not a `ROLE_TOOLING` entry. The deterministic roles
// (merge, ci) remain empty.
test("bindRoleTools binds exactly each role's declared tool subset", () => {
  const expected: Record<string, readonly string[]> = {
    triage: ["read_file", "search_files", "search_content", "write_todo"],
    refine: ["read_file", "search_files", "search_content", "apply_patch", "write_file", "skill_run", "write_todo"],
    research: ["read_file", "search_files", "search_content", "context7_query", "web_search", "write_todo"],
    implement: ["read_file", "search_files", "search_content", "apply_patch", "edit_file", "write_file", "append_audit", "run_tests", "run_typecheck", "run_command", "inspect_git_diff", "git_status", "create_commit", "write_todo", "context7_query"],
    review: ["read_file", "search_files", "search_content", "inspect_git_diff", "write_todo", "context7_query"],
    // `run_command` is the verify role's environment capture: the prompt
    // names `uname -s` and `node --version`, and the envelope requires
    // `operating_system` and `runtime_versions`. `run_tests` is restricted
    // to test runners and cannot answer either (corridor, 2026-10-22).
    verify: ["read_file", "search_files", "search_content", "run_tests", "run_typecheck", "run_command", "read_artifact", "write_todo"],
    merge: [],
    ci: [],
  };
  const deps = makeDeps(mkdtempSync(join(tmpdir(), "dsf-bindrole-")));
  for (const [role, names] of Object.entries(expected)) {
    const bound = bindRoleTools(role as "triage" | "refine" | "research" | "implement" | "review" | "verify" | "merge" | "ci", deps, undefined);
    assert.deepEqual(Object.keys(bound).sort(), [...names].sort(), role);
  }
});

// A deny-all gate propagates through bindRoleTools (the gate reaches
// the wrapped execute before the workspace body).
test("bindRoleTools applies the policy gate to the wired executes", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-bindrole-gate-"));
  try {
    const ws = new LocalWorkspace({ cwd: root });
    const deps = makeDeps(root);
    const denyAll = { name: "deny-all", allow: () => ({ allow: false, kind: "deny", reason: "nope" } as const) };
    const bound = bindRoleTools("triage", deps, denyAll);
    await assert.rejects(
      async () => (bound.read_file as unknown as { execute: (input: unknown) => unknown }).execute({ path: "x" }),
      (err: unknown) => {
        assert.ok(err instanceof Error && (err as Error).name === "PolicyDeniedError");
        assert.match((err as Error).message, /nope/);
        return true;
      },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// End-to-end: buildTriageSubgraph with toolDeps wires the role tools,
// the plan + toolLoop calls produce a valid envelope, and no wiring
// error is thrown at build time (a binding/schema mismatch would throw).
test("buildTriageSubgraph({ toolDeps }) binds wired tools and runs to an envelope", async () => {
  const root = makeTempGitRepo();
  try {
    const { model } = makeQueueModel([envelopeJson()]);
    const graph = buildTriageSubgraph({ model, toolDeps: makeDeps(root) });
    const result = (await graph.invoke({
      role: "triage",
      prompt: "- ticket_path: .scratch/wired/issues/01.md\n- current_state: needs-triage",
      cwd: root,
      operation_id: "op-wired-1",
    })) as { envelope: Envelope | null };
    assert.notStrictEqual(result.envelope, null);
    assert.equal(result.envelope!.kind, "triage");
    assert.equal(result.envelope!.operation_id, "op-wired-1");
    assert.ok(TriageAnalysisSchema.safeParse(result.envelope!.triage_analysis).success);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// --- the external-lookup tools (ADR-0017, ticket
// `dependency-resolution-grounding/02`) ----------------------------------
//
// `context7_query` and `web_search` were declared in three role allowlists
// and in every role prompt while the engine's wired catalog bound them to
// the not-wired stub. A role that called one got `ToolNotWiredError` at
// runtime, mid-dispatch. These tests pin that the two tools are wired, that
// they report failure as a typed value rather than throwing, and that no
// role can declare a tool the wired catalog cannot serve.

const RESOLVED_LIBRARY: Context7Library = {
  context7_id: "/expressjs/express",
  version: "v5.2.0",
  surface: "express.static(root, options)",
  source_url: "https://github.com/expressjs/express/blob/master/express.md",
  candidate_count: 3,
};

function makeStubContext7(
  behaviour: { record?: Context7Library; error?: Error } = {},
): Context7Client {
  return {
    async query() {
      if (behaviour.error !== undefined) throw behaviour.error;
      return behaviour.record ?? RESOLVED_LIBRARY;
    },
  };
}

function makeStubBrave(
  behaviour: { results?: BraveSearchResult[]; error?: Error } = {},
): BraveSearchClient {
  return {
    async search() {
      if (behaviour.error !== undefined) throw behaviour.error;
      return behaviour.results ?? [
        { title: "a title", url: "https://example.test/a", snippet: "a snippet" },
      ];
    },
  };
}

function makeDepsWith(
  root: string,
  context7Client?: Context7Client,
  webSearchClient?: BraveSearchClient,
): ToolDeps {
  return {
    ...makeDeps(root),
    ...(context7Client !== undefined ? { context7Client } : {}),
    ...(webSearchClient !== undefined ? { webSearchClient } : {}),
  };
}

type ToolExecute = (input: unknown, options: { toolCallId: string }) => unknown;

function execOf(
  catalog: Readonly<Record<string, { execute?: unknown }>>,
  name: string,
): ToolExecute {
  const execute = (catalog[name]?.execute ?? {}) as ToolExecute;
  return execute;
}

test("wired catalog: context7_query returns the resolved library record", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-wired-context7-"));
  try {
    const catalog = wiredToolCatalog(makeDepsWith(root, makeStubContext7()));
    const result = (await execOf(catalog, "context7_query")(
      { library: "express", query: "serve static files" },
      { toolCallId: "call_1" },
    )) as Context7QueryResult;
    assert.equal(result.ok, true);
    assert.equal(result.ok && result.library.context7_id, "/expressjs/express");
    assert.equal(result.ok && result.library.version, "v5.2.0");
    assert.equal(result.ok && result.library.source_url !== null, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired catalog: web_search returns the search results", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-wired-brave-"));
  try {
    const catalog = wiredToolCatalog(makeDepsWith(root, undefined, makeStubBrave()));
    const result = (await execOf(catalog, "web_search")(
      { query: "express static", max_results: 3 },
      { toolCallId: "call_1" },
    )) as WebSearchToolResult;
    assert.equal(result.ok, true);
    assert.equal(result.ok && result.results.length, 1);
    assert.equal(result.ok && result.results[0]!.url, "https://example.test/a");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired catalog: a missing context7 credential is a typed result, not a throw", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-wired-context7-auth-"));
  try {
    const catalog = wiredToolCatalog(
      makeDepsWith(
        root,
        makeStubContext7({ error: new Context7UnauthenticatedError() }),
      ),
    );
    const result = (await execOf(catalog, "context7_query")(
      { library: "express" },
      { toolCallId: "call_1" },
    )) as Context7QueryResult;
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.error, "Context7Unauthenticated");
    assert.match(!result.ok ? result.message : "", /CONTEXT7_API_KEY/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired catalog: every context7 failure mode is a distinct typed result", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-wired-context7-modes-"));
  const cases: Array<[Error, string]> = [
    [new Context7UnauthenticatedError(), "Context7Unauthenticated"],
    [new Context7NotFoundError("nope"), "Context7NotFound"],
    [new Context7UnavailableError(), "Context7Unavailable"],
  ];
  try {
    for (const [error, expected] of cases) {
      const catalog = wiredToolCatalog(
        makeDepsWith(root, makeStubContext7({ error })),
      );
      const result = (await execOf(catalog, "context7_query")(
        { library: "express" },
        { toolCallId: "call_1" },
      )) as Context7QueryResult;
      assert.equal(result.ok, false);
      assert.equal(!result.ok && result.error, expected);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired catalog: a missing brave credential is a typed result, not a throw", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-wired-brave-auth-"));
  try {
    const catalog = wiredToolCatalog(
      makeDepsWith(root, undefined, makeStubBrave({ error: new BraveSearchUnavailableError() })),
    );
    const result = (await execOf(catalog, "web_search")(
      { query: "anything" },
      { toolCallId: "call_1" },
    )) as WebSearchToolResult;
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.error, "WebSearchUnavailable");
    assert.match(!result.ok ? result.message : "", /BRAVE_SEARCH_API_KEY/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired catalog: the context7 tool's description states the resolution contract", () => {
  const catalog = wiredToolCatalog(makeDeps(mkdtempSync(join(tmpdir(), "dsf-wired-desc-"))));
  const description = catalog.context7_query?.description ?? "";
  assert.match(description, /resolve a package name/i);
  assert.match(description, /documentation excerpt/i);
  assert.match(description, /source URL/i);
});

// The pin that would have caught the original defect: every tool a role
// declares must have a working binding. A tool declared in an allowlist but
// bound to the not-wired stub fails at runtime, mid-dispatch, in the middle
// of the role's procedure.
test("wired catalog: every tool a role declares has a working binding", async () => {
  const root = makeTempGitRepo();
  try {
    const catalog = wiredToolCatalog(
      makeDepsWith(root, makeStubContext7(), makeStubBrave()),
    );
    for (const [role, tooling] of Object.entries(ROLE_TOOLING)) {
      for (const name of tooling.tools) {
        const execute = execOf(catalog, name);
        try {
          await execute({}, { toolCallId: `call-${role}-${name}` });
        } catch (err) {
          assert.ok(
            !(err instanceof Error && err.name === "ToolNotWiredError"),
            `role '${role}' declares '${name}' but the wired catalog does not serve it`,
          );
        }
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired catalog: the policy gate still governs the external-lookup tools", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-wired-context7-gate-"));
  try {
    const denyAll = {
      name: "deny-all",
      allow: () => ({ allow: false, kind: "deny", reason: "nope" } as const),
    };
    const { wiredTools } = await import("../../../lib/engine/seams/tools.ts");
    const bound = wiredTools(
      ["context7_query", "web_search"],
      makeDepsWith(root, makeStubContext7(), makeStubBrave()),
      denyAll,
    );
    for (const name of ["context7_query", "web_search"]) {
      await assert.rejects(
        async () =>
          (bound[name] as unknown as { execute: (input: unknown) => unknown }).execute({
            library: "express",
            query: "q",
          }),
        (err: unknown) => {
          assert.ok(err instanceof Error && (err as Error).name === "PolicyDeniedError");
          return true;
        },
        name,
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// The web-search seam's configured base was ignored: the client stored the
// base and then hardcoded the production endpoint, and it never sent the
// query at all.
test("web-search seam: the client targets its configured base and sends the query", async () => {
  const requests: string[] = [];
  const client = new HttpBraveSearchClient("key", "https://brave.test/", async (url) => {
    requests.push(url);
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ web: { results: [] } }),
      json: async () => ({ web: { results: [] } }),
    };
  });
  await client.search("express static", 5);
  assert.equal(requests.length, 1);
  const url = new URL(requests[0]!);
  assert.equal(url.origin + url.pathname.replace(/\/res\/v1\/web\/search$/, ""), "https://brave.test");
  assert.equal(url.searchParams.get("q"), "express static");
  assert.equal(url.searchParams.get("count"), "5");
});

// The real no-credential path: no client injected, no credential in the
// environment. The wired catalog builds its own client from the env, and
// the call must return a typed result naming the missing credential rather
// than throwing or reporting an empty success.
const ORIGINAL_CONTEXT7_KEY = process.env["CONTEXT7_API_KEY"];
const ORIGINAL_BRAVE_KEY = process.env["BRAVE_SEARCH_API_KEY"];

test("wired catalog: with no context7 credential the tool returns a typed reason", async () => {
  delete process.env["CONTEXT7_API_KEY"];
  const root = mkdtempSync(join(tmpdir(), "dsf-wired-context7-nokey-"));
  try {
    const catalog = wiredToolCatalog(makeDeps(root));
    const result = (await execOf(catalog, "context7_query")(
      { library: "express" },
      { toolCallId: "call_1" },
    )) as Context7QueryResult;
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.error, "Context7Unauthenticated");
    assert.match(!result.ok ? result.message : "", /CONTEXT7_API_KEY/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired catalog: with no brave credential the tool returns a typed reason", async () => {
  delete process.env["BRAVE_SEARCH_API_KEY"];
  const root = mkdtempSync(join(tmpdir(), "dsf-wired-brave-nokey-"));
  try {
    const catalog = wiredToolCatalog(makeDeps(root));
    const result = (await execOf(catalog, "web_search")(
      { query: "anything" },
      { toolCallId: "call_1" },
    )) as WebSearchToolResult;
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.error, "WebSearchUnavailable");
    assert.match(!result.ok ? result.message : "", /BRAVE_SEARCH_API_KEY/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test.after(() => {
  if (ORIGINAL_CONTEXT7_KEY === undefined) delete process.env["CONTEXT7_API_KEY"];
  else process.env["CONTEXT7_API_KEY"] = ORIGINAL_CONTEXT7_KEY;
  if (ORIGINAL_BRAVE_KEY === undefined) delete process.env["BRAVE_SEARCH_API_KEY"];
  else process.env["BRAVE_SEARCH_API_KEY"] = ORIGINAL_BRAVE_KEY;
});

// --- the git_status tool (ticket `implement-tool-surface/01`) --------------
//
// The implement role wanted the untracked file list. `inspect_git_diff` does
// not report untracked files, `run_tests` cannot run `git`, and no tool could.
// The role inferred the list from the diff and got it wrong: the ticket's
// own test file was left out of the commit, and the verify step then
// reported "17/17 green" against a commit that did not contain seven of the
// seventeen cases.

test("wired catalog: git_status reports tracked and untracked paths", async () => {
  const root = makeTempGitRepo();
  try {
    writeFileSync(join(root, "README.md"), "changed\n", "utf8");
    writeFileSync(join(root, "uncommitted.test.ts"), "test\n", "utf8");
    const catalog = wiredToolCatalog(makeDeps(root));
    const result = (await execOf(catalog, "git_status")({}, { toolCallId: "call_1" })) as {
      ok: boolean;
      paths?: Array<{ path: string; tracked: boolean }>;
      total?: number;
    };
    assert.equal(result.ok, true);
    const paths = result.paths ?? [];
    const changed = paths.find((p) => p.path === "README.md");
    assert.ok(changed !== undefined, `README.md must be reported: ${JSON.stringify(paths)}`);
    assert.equal(changed!.tracked, true, "a modified tracked file is tracked");
    const untracked = paths.find((p) => p.path === "uncommitted.test.ts");
    assert.ok(
      untracked !== undefined,
      `the untracked file must be reported: ${JSON.stringify(paths)}`,
    );
    assert.equal(untracked!.tracked, false, "an untracked file is not tracked");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired catalog: git_status reports that a non-git tree has no status", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-git-status-plain-"));
  try {
    const catalog = wiredToolCatalog(makeDeps(root));
    const result = (await execOf(catalog, "git_status")({}, { toolCallId: "call_1" })) as {
      ok: boolean;
      error?: string;
    };
    assert.equal(result.ok, false);
    assert.equal(result.error, "GIT_STATUS_UNAVAILABLE");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// --- the run_command tool (ticket `implement-tool-surface/02`) -----------
//
// `run_tests` splits its command on whitespace, so a quoted argument
// reaches the process with the quotes still on it. The role's only way
// around that was a script file on disk, and four of those helper files
// were still in the target tree at the end of the sweep.

test("wired catalog: run_command passes an argument with a space intact", async () => {
  const root = makeTempGitRepo();
  try {
    const catalog = wiredToolCatalog(makeDeps(root));
    const result = (await execOf(catalog, "run_command")(
      { command: "node", args: ["-e", "console.log('a b c')"] },
      { toolCallId: "call_1" },
    )) as { stdout?: string; exitCode?: number };
    assert.equal(result.exitCode, 0, JSON.stringify(result));
    assert.match(
      result.stdout ?? "",
      /a b c/,
      "the argument must reach the process as one argument, not three",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired catalog: run_command does not treat a semicolon as a separator", async () => {
  const root = makeTempGitRepo();
  try {
    const catalog = wiredToolCatalog(makeDeps(root));
    const result = (await execOf(catalog, "run_command")(
      { command: "node", args: ["-e", "console.log('a;b')"] },
      { toolCallId: "call_1" },
    )) as { stdout?: string };
    assert.match(result.stdout ?? "", /a;b/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired catalog: run_command refuses a binary outside the allowlist", async () => {
  const root = makeTempGitRepo();
  try {
    const catalog = wiredToolCatalog(makeDeps(root));
    await assert.rejects(
      async () =>
        execOf(catalog, "run_command")(
          { command: "curl", args: ["https://example.test"] },
          { toolCallId: "call_1" },
        ),
      (err: unknown) => {
        assert.ok(err instanceof Error, "the refusal must be an error");
        assert.match(err.message, /not a test runner|allowlist|refused/i);
        return true;
      },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired catalog: the policy gate sees the command's arguments", async () => {
  // A policy that allows "node -e" must not allow "node script.js": the
  // signature the gate reads is the binary plus its arguments, so the
  // allowlist entry means what it says.
  const root = makeTempGitRepo();
  try {
    const deps = makeDeps(root);
    const gate = defaultPolicyGate({ allowCommands: ["node -e"] });
    const { wiredTools } = await import("../../../lib/engine/seams/tools.ts");
    const bound = wiredTools(["run_command"], deps, gate);
    await assert.rejects(
      async () =>
        (bound.run_command as unknown as { execute: (input: unknown) => unknown }).execute({
          command: "node",
          args: ["script.js"],
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error && (err as Error).name === "PolicyDeniedError");
        return true;
      },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// --- the edit_file tool (ticket `implement-tool-surface/03`) -------------
//
// `apply_patch` is git-apply: the hunk's context must match the file
// exactly, so a model writing a hunk from memory fails on the context
// rather than on the change it meant. Seven of one dispatch's
// thirty-nine steps were patch failures, and the role's fallback was to
// rewrite the whole file.

test("wired catalog: edit_file replaces an exact string and leaves the rest alone", async () => {
  const root = makeTempGitRepo();
  try {
    const original = "line one\nline two\nline three\n";
    writeFileSync(join(root, "file.txt"), original, "utf8");
    const catalog = wiredToolCatalog(makeDeps(root));
    const result = (await execOf(catalog, "edit_file")(
      { path: "file.txt", old_text: "line two", new_text: "line TWO" },
      { toolCallId: "call_1" },
    )) as { ok: boolean; replaced?: boolean };
    assert.equal(result.ok, true);
    assert.equal(result.replaced, true);
    assert.equal(
      readFileSync(join(root, "file.txt"), "utf8"),
      "line one\nline TWO\nline three\n",
      "only the replaced string changes",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired catalog: edit_file reports that the text is not in the file", async () => {
  const root = makeTempGitRepo();
  try {
    writeFileSync(join(root, "file.txt"), "line one\n", "utf8");
    const catalog = wiredToolCatalog(makeDeps(root));
    const result = (await execOf(catalog, "edit_file")(
      { path: "file.txt", old_text: "not here", new_text: "x" },
      { toolCallId: "call_1" },
    )) as { ok: boolean; reason?: string; occurrences?: number };
    assert.equal(result.ok, false);
    assert.equal(result.occurrences, 0);
    assert.match(result.reason ?? "", /not in the file/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired catalog: edit_file refuses to guess when the text appears twice", async () => {
  const root = makeTempGitRepo();
  try {
    writeFileSync(join(root, "file.txt"), "same\nother\nsame\n", "utf8");
    const catalog = wiredToolCatalog(makeDeps(root));
    const result = (await execOf(catalog, "edit_file")(
      { path: "file.txt", old_text: "same", new_text: "changed" },
      { toolCallId: "call_1" },
    )) as { ok: boolean; reason?: string; occurrences?: number };
    assert.equal(result.ok, false);
    assert.equal(result.occurrences, 2);
    assert.match(result.reason ?? "", /appears 2 times/);
    assert.equal(
      readFileSync(join(root, "file.txt"), "utf8"),
      "same\nother\nsame\n",
      "an ambiguous replacement must not be guessed",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// --- the append_audit tool (ticket `implement-tool-surface/04`) -----------
//
// The `## Audit` block is a structured, engine-owned document. The role was
// asked to write a row into it by hand, and its only route to the block was
// a text editor — four steps and a temporary file for one line.

const MINIMAL_TICKET = `Status: ready-to-implement

# Some ticket title

Body content here.

## Audit
`;

test("wired catalog: append_audit records the note in the ticket's audit trail", async () => {
  const root = makeTempGitRepo();
  try {
    const ticketPath = join(root, ".scratch", "feature", "issues", "01-x.md");
    mkdirSync(join(root, ".scratch", "feature", "issues"), { recursive: true });
    writeFileSync(ticketPath, MINIMAL_TICKET, "utf8");

    let counter = 0;
    const deps: ToolDeps = {
      ...makeDeps(root),
      ticketPath,
      generateEventId: () => `evt-dispatch-${(counter += 1).toString().padStart(4, "0")}`,
      actorId: "dsf-implement",
    };
    const catalog = wiredToolCatalog(deps);
    const result = (await execOf(catalog, "append_audit")(
      { reason: "implemented FR-3 static asset serving" },
      { toolCallId: "call_1" },
    )) as { ok: boolean; event_id?: string };
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.event_id, "evt-dispatch-0001", "the row shares the dispatch's event-id sequence");

    const content = readFileSync(ticketPath, "utf8");
    const headings = content.match(/^##\s+Audit\s*$/gm) ?? [];
    assert.equal(headings.length, 1, "the block must still have exactly one heading");
    assert.match(content, /implemented FR-3 static asset serving/);
    // The row is a canonical audit event.
    const row = content
      .split(/\r?\n/)
      .find((line) => line.includes("implemented FR-3 static asset serving"));
    assert.ok(row !== undefined);
    const parsed = JSON.parse(row) as {
      event_type: string;
      actor_type: string;
      actor_id: string;
      event_id: string;
    };
    assert.equal(parsed.event_type, "note");
    assert.equal(parsed.actor_type, "agent");
    assert.equal(parsed.actor_id, "dsf-implement");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired catalog: append_audit reports that a dispatch with no ticket has no trail", async () => {
  const root = makeTempGitRepo();
  try {
    const catalog = wiredToolCatalog(makeDeps(root));
    const result = (await execOf(catalog, "append_audit")(
      { reason: "nothing to append to" },
      { toolCallId: "call_1" },
    )) as { ok: boolean; error?: string };
    assert.equal(result.ok, false);
    assert.equal(result.error, "NO_TICKET");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// --- the tool surface's refusals and directory creation (ticket
// `implement-tool-surface/06`) -------------------------------------------
//
// `run_command` refused with `run_tests`'s message, which said the tool
// "runs the repository's test command only". The model believed it and
// stopped using the tool for anything but a bare test runner. And
// `write_file` could not create a file's parent directory, so a role
// writing into a new directory had to write a setup script and run it.

test("wired catalog: a refused run_command names its own contract, not the test runner's", async () => {
  const root = makeTempGitRepo();
  try {
    const catalog = wiredToolCatalog(makeDeps(root));
    await assert.rejects(
      async () =>
        execOf(catalog, "run_command")(
          { command: "mkdir", args: ["public"] },
          { toolCallId: "call_1" },
        ),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /not an allowed binary/);
        assert.doesNotMatch(
          err.message,
          /test command/i,
          "the refusal must not claim the tool runs the repository's test command",
        );
        assert.match(err.message, /node/, "the refusal must name the allowed binaries");
        return true;
      },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired catalog: write_file creates the file's parent directory", async () => {
  const root = makeTempGitRepo();
  try {
    const catalog = wiredToolCatalog(makeDeps(root));
    const result = (await execOf(catalog, "write_file")(
      { path: "public/index.html", content: "<html></html>\n" },
      { toolCallId: "call_1" },
    )) as { ok?: boolean } | undefined;
    assert.ok(result === undefined || result.ok !== false, JSON.stringify(result));
    assert.ok(
      existsSync(join(root, "public", "index.html")),
      "the write must create the directory the file goes in",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
