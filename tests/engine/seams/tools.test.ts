// Ticket 03: the agent-visible tool surface (spec ID #16, #18). The catalog is
// contract-only — every execute is a stub throwing `ToolNotWiredError` until
// the per-role subgraph migrations (tickets 04-10) bind Workspace-backed
// bodies. `bindTools` wraps a role's declared subset with the Vercel AI SDK
// `tool()` helper so role subgraphs bind a uniform ToolSet.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  bindTools,
  TOOL_CATALOG,
  TOOL_NAMES,
  ToolNotWiredError,
  type ToolName,
} from "../../../lib/engine/seams/tools.ts";
import { roleTools as mergeRoleTools } from "../../../.opencode/skills/merge/tools-bind.ts";
import { RoleTooling as MergeTooling } from "../../../.opencode/skills/merge/schemas.ts";
import { roleTools as triageRoleTools } from "../../../.opencode/skills/triage/tools-bind.ts";
import { RoleTooling as TriageTooling } from "../../../.opencode/skills/triage/schemas.ts";

test("tools: TOOL_NAMES lists the 11 canonical tool names (spec ID #16)", () => {
  assert.deepEqual([...TOOL_NAMES], [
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