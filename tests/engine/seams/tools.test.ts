// Ticket 03: the agent-visible tool surface (spec ID #16, #18). Two binding
// modes: `bindTools` wraps the contract-only catalog (executes throw
// `ToolNotWiredError` when no seams were supplied for the run), while
// `wiredTools` / `wiredToolCatalog` close each execute over real Workspace /
// ArtifactStore / SkillRegistry instances — what the dispatch primitive
// constructs per call (remediation of the unwired migration). Both modes
// wrap with the Vercel AI SDK `tool()` helper behind the policy gate so role
// subgraphs bind a uniform ToolSet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  bindTools,
  wiredToolCatalog,
  wiredTools,
  TOOL_CATALOG,
  TOOL_NAMES,
  ToolNotWiredError,
  ToolCommandRefusedError,
  ToolBinaryRefusedError,
  type ToolDeps,
  type ToolName,
} from "../../../lib/engine/seams/tools.ts";
import {
  PolicyDeniedError,
  allowAllGate,
  defaultPolicyGate,
} from "../../../lib/engine/seams/policy-gate.ts";
import { LocalWorkspace } from "../../../lib/engine/seams/workspace/local.ts";
import { LocalArtifactStore } from "../../../lib/engine/seams/artifact-store/local.ts";
import {
  SkillNotFoundError,
  loadSkill,
} from "../../../lib/engine/seams/skill-registry.ts";
import {
  TodoStore,
  TodoAlreadyInProgressError,
} from "../../../lib/engine/seams/todo-store.ts";
import { ensureRuntimeSkillExecutorsWired } from "../../../lib/engine/langgraph/skill-executors.ts";
import { DispatchError } from "../../../lib/engine/dispatch.ts";
import { roleTools as mergeRoleTools } from "../../../skills/dsf-merge/tools-bind.ts";
import { RoleTooling as MergeTooling } from "../../../skills/dsf-merge/schemas.ts";
import { roleTools as triageRoleTools } from "../../../skills/dsf-triage/tools-bind.ts";
import { RoleTooling as TriageTooling } from "../../../skills/dsf-triage/schemas.ts";

test("tools: TOOL_NAMES lists the 15 canonical tool names (spec ID #16, ADR-0017, ADR-0019)", () => {
  assert.deepEqual([...TOOL_NAMES], [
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
  ]);
});

test("tools: every catalog entry carries the spec's tool triple", () => {
  for (const name of TOOL_NAMES) {
    const def = TOOL_CATALOG[name];
    assert.equal(def.name, name);
    assert.ok(def.description.length > 0, `${name} must have a description`);
    assert.equal(typeof def.execute, "function");
    assert.ok(def.inputSchema !== undefined, `${name} must carry an input schema`);
  }
});

// Ticket `corridor-2026-10-22/22`: verify passed `{"command":"node --version"}`
// and was refused, then repeated the shape with `npm --version`. The field is
// one binary name; the description and the refusal both have to say so.
test("tools: run_command says `command` is one binary and flags go in `args`", () => {
  const description = TOOL_CATALOG.run_command.description;
  assert.match(description, /one allowlisted binary/i);
  assert.match(description, /every flag and argument goes in\s+`args`/i);
  assert.match(description, /not a\s+binary and is refused/i);

  const message = new ToolBinaryRefusedError("run_command", "node --version", [
    "node",
    "npm",
  ]).message;
  assert.match(message, /Put the binary in `command` and each flag in `args`/);
  assert.match(message, /"command":"node","args":\["--version"\]/);
});

test("tools: bindTools wraps a declared subset as Vercel AI SDK function tools", () => {
  const bound = bindTools(["read_file"]);
  const toolObj = bound.read_file as {
    description?: string;
    inputSchema?: unknown;
    execute?: unknown;
  };
  assert.equal(typeof toolObj.execute, "function");
  assert.ok(toolObj.description !== undefined && toolObj.description.length > 0);
  assert.ok(toolObj.inputSchema !== undefined);
});

test("tools: the wrapped execute still throws ToolNotWiredError (contract-only)", async () => {
  const bound = bindTools(TOOL_NAMES);
  const exec = (
    bound.read_artifact as unknown as {
      execute: (input: unknown, options: { toolCallId: string }) => unknown;
    }
  ).execute;
  await assert.rejects(
    async () => exec({ artifact_id: "a-1" }, { toolCallId: "call_1" }),
    ToolNotWiredError,
  );
});

test("tools: bindTools binds every canonical name in one call", () => {
  const bound = bindTools(TOOL_NAMES);
  assert.deepEqual(Object.keys(bound).sort(), [...TOOL_NAMES].sort());
});

test("tools: bindTools rejects a name outside the catalog", () => {
  assert.throws(
    () => bindTools(["bogus"] as unknown as ToolName[]),
    /no tool registered for 'bogus'/,
  );
});

test("tools: bindTools wraps every execute with a policy gate (ticket 12)", async () => {
  // With a denying gate the typed PolicyDeniedError fires BEFORE the catalog
  // stub runs; an allowed call falls through to the (contract-only) stub.
  const gated = bindTools(["run_tests"], defaultPolicyGate({ allowCommands: ["npm test"] }));
  const runTests = (gated as unknown as Record<string, { execute: (input: unknown) => unknown }>)[
    "run_tests"
  ]!;
  await assert.rejects(
    async () => runTests.execute({ command: "npm install" }),
    (err: unknown) => {
      assert.ok(err instanceof PolicyDeniedError);
      assert.equal(err.op.tool, "run_tests");
      assert.equal(err.op.command, "npm install");
      return true;
    },
  );
  // Allowed commands fall through to the (contract-only) catalog stub.
  await assert.rejects(
    async () => runTests.execute({ command: "npm test" }),
    ToolNotWiredError,
  );
});

test("tools: bindTools defaults to the allow-all gate (existing surface unchanged)", async () => {
  const bound = bindTools(TOOL_NAMES);
  // No gate configured -> execute falls through to the contract stub.
  await assert.rejects(
    async () =>
      (bound.read_file as unknown as { execute: (input: unknown) => unknown }).execute({ path: "x" }),
    ToolNotWiredError,
  );
  assert.equal(allowAllGate.allow({ tool: "run", command: "curl http://evil" }), true);
});

test("tools: role tools-bind modules bind exactly their declared subset", () => {
  assert.deepEqual(
    Object.keys(triageRoleTools).sort(),
    [...TriageTooling.tools].sort(),
  );
});

test("tools: the merge role binds no model tools (deterministic subgraph)", () => {
  assert.equal(MergeTooling.tools.length, 0);
  assert.deepEqual(Object.keys(mergeRoleTools), []);
});

// ---- Wired catalog (remediation: real Workspace-backed executes) ----
// These exercises close each execute over a real LocalWorkspace /
// LocalArtifactStore / SkillRegistry — the exact deps the dispatch
// primitive constructs per call (ticket 13 remediation). A real git
// repo is used wherever a commit or ref-to-ref diff is asserted.

function makeTempGitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsf-wired-tools-"));
  execSync("git init -q", { cwd: dir });
  execSync('git config user.name "DSF Test"', { cwd: dir });
  execSync('git config user.email "dsf-test@example.com"', { cwd: dir });
  writeFileSync(join(dir, "README.md"), "hello\n", "utf8");
  execSync("git add -A && git commit -qm init", { cwd: dir });
  return dir;
}

function makeWiredDeps(root: string, ws?: LocalWorkspace, todoStore?: TodoStore): ToolDeps {
  return {
    workspace: ws ?? new LocalWorkspace({ cwd: root }),
    artifactStore: new LocalArtifactStore({ root: join(root, ".artifacts") }),
    skills: { loadSkill },
    todoStore: todoStore ?? new TodoStore(),
  };
}

const README_PATCH = [
  "diff --git a/README.md b/README.md",
  "--- a/README.md",
  "+++ b/README.md",
  "@@ -1 +1,2 @@",
  " hello",
  "+world",
  "",
].join("\n");

test("wired tools: read_file/search_files/search_content/apply_patch execute against the real Workspace", async () => {
  const repo = makeTempGitRepo();
  try {
    const catalog = wiredToolCatalog(makeWiredDeps(repo));

    assert.equal(await catalog.read_file.execute({ path: "README.md" }), "hello\n");

    const all = (await catalog.search_files.execute({ pattern: "*.md" })) as { path: string }[];
    assert.deepEqual(all.map((e) => e.path), ["README.md"]);
    assert.deepEqual((await catalog.search_files.execute({ pattern: "doc/*" })) as { path: string }[], []);

    const hits = (await catalog.search_content.execute({ query: "^hello$" })) as string[];
    assert.deepEqual(hits, ["README.md:1:hello"]);

    await catalog.apply_patch.execute({ path: "README.md", patch: README_PATCH });
    assert.equal(await catalog.read_file.execute({ path: "README.md" }), "hello\nworld\n");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("wired tools: run_tests/run_typecheck route through workspace.run with the documented argv", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-wired-run-"));
  try {
    const calls: string[] = [];
    const ws = new LocalWorkspace({
      cwd: root,
      runner: async (opts) => {
        calls.push([opts.command, ...(opts.args ?? [])].join(" "));
        return { stdout: "ok", stderr: "", exitCode: 0, durationMs: 0, killedByTimeout: false };
      },
    });
    // Package.json with both scripts so the probe path is exercised.
    writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { test: "node --test", typecheck: "tsc --noEmit" } }), "utf8");
    const catalog = wiredToolCatalog(makeWiredDeps(root, ws));
    await catalog.run_tests.execute({});
    await catalog.run_tests.execute({ command: "vitest run" });
    await catalog.run_typecheck.execute({});
    assert.deepEqual(calls, ["node --test", "vitest run", "npm run typecheck"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired tools: run_tests refuses non-test-runner commands (rerun ticket 08)", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-wired-run-"));
  try {
    const calls: string[] = [];
    const ws = new LocalWorkspace({
      cwd: root,
      runner: async (opts) => {
        calls.push([opts.command, ...(opts.args ?? [])].join(" "));
        return { stdout: "ok", stderr: "", exitCode: 0, durationMs: 0, killedByTimeout: false };
      },
    });
    writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }), "utf8");
    const catalog = wiredToolCatalog(makeWiredDeps(root, ws));

    await assert.rejects(
      // `ToolDefinition.execute` returns `Promise<unknown> | unknown` — TS
      // collapses that union to `unknown`, so the direct invocation is not
      // assignable to `assert.rejects`'s first parameter. The async arrow
      // widens the return to Promise<unknown> without a cast.
      async () => catalog.run_tests.execute({ command: "git reset --mixed HEAD~1" }),
      (err: unknown) =>
        err instanceof ToolCommandRefusedError &&
        err.toolName === "run_tests" &&
        /test runner/.test(err.message) &&
        /^git$/.test(err.firstToken),
      "an arbitrary command must be refused before it reaches the workspace runner",
    );
    assert.deepEqual(calls, [], "the refused command must not reach the workspace runner");

    // The runner allowlist still executes caller-supplied test commands.
    await catalog.run_tests.execute({ command: "node --test" });
    await catalog.run_tests.execute({ command: "pnpm vitest run" });
    assert.deepEqual(calls, ["node --test", "pnpm vitest run"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired tools: create_commit returns the real SHA; inspect_git_diff supports working-tree, ref, and pathspec scopes", async () => {
  const repo = makeTempGitRepo();
  try {
    const catalog = wiredToolCatalog(makeWiredDeps(repo));

    await catalog.apply_patch.execute({ path: "README.md", patch: README_PATCH });
    const dirty = (await catalog.inspect_git_diff.execute({})) as string;
    assert.match(dirty, /\+world/);
    assert.match((await catalog.inspect_git_diff.execute({ pathspec: "README.md" })) as string, /\+world/);

    const first = (await catalog.create_commit.execute({ message: "docs: add world line" })) as { sha: string; files: string[] };
    assert.match(first.sha, /^[0-9a-f]{40}$/);
    assert.deepEqual(first.files, ["README.md"]);

    writeFileSync(join(repo, "README.md"), "hello\nworld\nagain\n", "utf8");
    const second = (await catalog.create_commit.execute({ message: "docs: add again line" })) as { sha: string };
    assert.notEqual(second.sha, first.sha);

    const refs = (await catalog.inspect_git_diff.execute({ base: first.sha, head: second.sha })) as string;
    assert.match(refs, /\+again/);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("wired tools: list_artifacts returns summaries (no bytes) and read_artifact decodes, both ticket-filterable", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-wired-artifacts-"));
  try {
    const store = new LocalArtifactStore({ root: join(root, ".artifacts") });
    await store.put({ type: "diff", bytes: new TextEncoder().encode("--- a/x\n+++ b/x\n"), ticketId: "01-fix" });
    await store.put({ type: "test-report", bytes: new TextEncoder().encode("42 passed") });
    const catalog = wiredToolCatalog(makeWiredDeps(root));

    const all = (await catalog.list_artifacts.execute({})) as Record<string, unknown>[];
    assert.equal(all.length, 2);
    for (const record of all) {
      assert.ok(!("bytes" in record), "summaries must not ship the byte payload");
      assert.match(String(record.sha256), /^[0-9a-f]{64}$/);
    }

    const scoped = (await catalog.list_artifacts.execute({ ticket_id: "01-fix" })) as Record<string, unknown>[];
    assert.equal(scoped.length, 1);
    assert.equal(scoped[0]!.ticketId, "01-fix");

    const read = (await catalog.read_artifact.execute({ artifact_id: String(scoped[0]!.id) })) as { content: string; sha256: string };
    assert.equal(read.content, "--- a/x\n+++ b/x\n");
    assert.match(read.sha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired tools: skill_run surfaces SkillNotFoundError for an unknown skill", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-wired-skill-"));
  try {
    const catalog = wiredToolCatalog(makeWiredDeps(root));
    await assert.rejects(
      async () => catalog.skill_run.execute({ name: "bogus" }),
      SkillNotFoundError,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired tools: write_todo closes over the dispatch's TodoStore (ADR-0019)", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-wired-write-todo-"));
  try {
    const store = new TodoStore();
    const catalog = wiredToolCatalog(makeWiredDeps(root, undefined, store));

    const added = (await catalog.write_todo.execute({ action: "add", description: "red test" })) as string;
    assert.match(added, /^Added: \[[0-9a-f-]{8}\] red test$/);

    // Two items, start the first, then start the second: must reject via
    // the single-active invariant.
    const second = (await catalog.write_todo.execute({ action: "add", description: "green impl" })) as string;
    assert.match(second, /^Added: \[[0-9a-f-]{8}\] green impl$/);

    const items = store.list();
    await catalog.write_todo.execute({ action: "start", id: items[0]!.id });
    await assert.rejects(
      async () => catalog.write_todo.execute({ action: "start", id: items[1]!.id }),
      (err: unknown) => {
        assert.ok(err instanceof TodoAlreadyInProgressError);
        assert.equal((err as TodoAlreadyInProgressError).activeId, items[0]!.id);
        return true;
      },
    );

    // The list rendering is what the model sees on the `list` action.
    const listed = (await catalog.write_todo.execute({ action: "list" })) as string;
    assert.match(listed, /\[in_progress\] [0-9a-f-]{8}: red test/);
    assert.match(listed, /\[pending\] [0-9a-f-]{8}: green impl/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired tools: skill_run routes a registered skill through its role subgraph (typed model-resolution refusal)", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-wired-skill-route-"));
  const prev = {
    model: process.env.DSF_MODEL,
    envelope: process.env.DSF_REPLAY_ENVELOPE,
    script: process.env.REPLAY_SCRIPT,
  };
  // Force deterministic model-resolution refusal (no network): the
  // dispatch's model slot must fail typed — proving the skill body is
  // the subgraph adapter rather than the registry's registered stub.
  process.env.DSF_MODEL = "bogus/no-such-provider";
  delete process.env.DSF_REPLAY_ENVELOPE;
  delete process.env.REPLAY_SCRIPT;
  try {
    ensureRuntimeSkillExecutorsWired();
    const catalog = wiredToolCatalog(makeWiredDeps(root));
    await assert.rejects(
      async () =>
        catalog.skill_run.execute({
          name: "triage",
          input: { ticket_id: "01-x", request: "triage this ticket" },
        }),
      (err: unknown) => {
        assert.ok(err instanceof DispatchError, `expected DispatchError, got ${String(err)}`);
        assert.equal((err as DispatchError).code, "SPAWN_FAILED");
        assert.equal((err as DispatchError).role, "triage");
        return true;
      },
    );
  } finally {
    if (prev.model === undefined) delete process.env.DSF_MODEL; else process.env.DSF_MODEL = prev.model;
    if (prev.envelope === undefined) delete process.env.DSF_REPLAY_ENVELOPE; else process.env.DSF_REPLAY_ENVELOPE = prev.envelope;
    if (prev.script === undefined) delete process.env.REPLAY_SCRIPT; else process.env.REPLAY_SCRIPT = prev.script;
    rmSync(root, { recursive: true, force: true });
  }
});

test("wired tools: wiredTools enforces the policy gate before the real body runs", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-wired-gate-"));
  try {
    const calls: string[] = [];
    const ws = new LocalWorkspace({
      cwd: root,
      runner: async (opts) => {
        calls.push([opts.command, ...(opts.args ?? [])].join(" "));
        return { stdout: "", stderr: "", exitCode: 0, durationMs: 0, killedByTimeout: false };
      },
    });
    const deps: ToolDeps = {
      workspace: ws,
      artifactStore: new LocalArtifactStore({ root: join(root, ".artifacts") }),
      skills: { loadSkill },
      todoStore: new TodoStore(),
    };
    const gated = wiredTools(["run_tests"], deps, defaultPolicyGate({ allowCommands: ["npm test"] }));
    const runTests = gated.run_tests as unknown as { execute: (input: unknown, options: { toolCallId: string }) => Promise<unknown> };
    await assert.rejects(
      async () => runTests.execute({ command: "npm install" }, { toolCallId: "call_1" }),
      PolicyDeniedError,
    );
    assert.deepEqual(calls, [], "a denied call must never reach workspace.run");

    await runTests.execute({ command: "npm test" }, { toolCallId: "call_2" });
    assert.deepEqual(calls, ["npm test"], "an allowed call falls through to the wired body");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});