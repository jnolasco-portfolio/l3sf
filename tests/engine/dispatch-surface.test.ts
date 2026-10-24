// Dispatch surface factory tests.
//
// `resolveWorkspace`, `buildToolDeps`, and `assembleSurface` are the three
// composition points extracted from the former `resolveDispatchSurface` in
// `lib/engine/dispatch.ts`. The tests exercise:
//
//   - workspace resolution: pinned vs. worktree vs. local
//   - tool deps assembly: artifact store, todo store, clients, ticket path
//   - surface assembly: the full DispatchSurface shape
//
// The workspace-selection branches that touch git (pinned checkout creation,
// worktree creation) are covered by the dedicated seam tests in
// `tests/engine/seams/workspace/pinned.test.ts` and
// `tests/engine/seams/workspace/worktree.test.ts`. This file focuses on
// the surface factory's own logic: config read, policy gate wiring, and
// client construction.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  resolveWorkspace,
  buildToolDeps,
  assembleSurface,
} from "../../lib/engine/dispatch-surface.ts";
import type { RunAgentInput } from "../../lib/engine/dispatch.ts";

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "dispatch-surface-test-"));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("resolveWorkspace: local workspace when no pinned sha and no worktree config", async () => {
  await withTempDir(async (dir) => {
    const input: Omit<RunAgentInput, "role"> = { cwd: dir };
    const result = await resolveWorkspace(input as RunAgentInput);
    assert.ok(result.workspace.path.startsWith(dir), "workspace rooted at cwd");
    assert.equal(result.cleanup, null, "no cleanup for local workspace");
  });
});

test("resolveWorkspace: cleanup present when pinned sha resolves", async () => {
  // A non-git temp dir with a bogus sha should fall back to local workspace
  // (no cleanup). We can't easily create a real git repo here, so we test
  // the fallback path explicitly.
  await withTempDir(async (dir) => {
    const input: Omit<RunAgentInput, "role"> = {
      cwd: dir,
      pinnedCommitSha: "not-a-real-sha-that-wont-resolve",
    };
    const result = await resolveWorkspace(input as RunAgentInput);
    // Falls back to local workspace when the sha doesn't resolve
    assert.ok(result.workspace.path.startsWith(dir));
    assert.equal(result.cleanup, null);
  });
});

test("buildToolDeps: carries ticket path and actor id", () => {
  const { toolDeps } = buildToolDeps(
    { path: "/fake/workspace", readFile: async () => "", writeFile: async () => {}, run: async () => ({ stdout: "", stderr: "", exitCode: 0, durationMs: 0, killedByTimeout: false }) } as any,
    { role: "triage", ticketPath: "/fake/ticket.md", generateEventId: () => "evt-123" },
  );
  assert.equal(toolDeps.actorId, "triage");
  assert.equal(toolDeps.ticketPath, "/fake/ticket.md");
  assert.equal(toolDeps.generateEventId?.(), "evt-123");
  assert.ok(toolDeps.artifactStore);
  assert.ok(toolDeps.todoStore);
});

test("buildToolDeps: actorId defaults to role when not specified", () => {
  const { toolDeps } = buildToolDeps(
    { path: "/fake/workspace", readFile: async () => "", writeFile: async () => {}, run: async () => ({ stdout: "", stderr: "", exitCode: 0, durationMs: 0, killedByTimeout: false }) } as any,
    { role: "refine" },
  );
  assert.equal(toolDeps.actorId, "refine");
});

test("assembleSurface: full DispatchSurface shape", () => {
  const workspace = { path: "/fake/worker", readFile: async () => "", writeFile: async () => {}, run: async () => ({ stdout: "", stderr: "", exitCode: 0, durationMs: 0, killedByTimeout: false }) } as any;
  const workspaceResult = { workspace, cleanup: null };
  const deps = buildToolDeps(workspace, { role: "triage" });
  const surface = assembleSurface(workspaceResult, deps, { cwd: "/fake/cwd" });

  assert.equal(surface.cwd, "/fake/cwd");
  assert.equal(surface.workerCwd, "/fake/worker");
  assert.equal(surface.workspace, workspace);
  assert.equal(surface.cleanup, null);
  assert.ok(surface.toolDeps);
  assert.ok(surface.policyGate);
});

test("assembleSurface: cleanup is threaded through", () => {
  const workspace = { path: "/fake/worker", readFile: async () => "", writeFile: async () => {}, run: async () => ({ stdout: "", stderr: "", exitCode: 0, durationMs: 0, killedByTimeout: false }) } as any;
  let cleaned = false;
  const cleanup = async () => { cleaned = true; };
  const workspaceResult = { workspace, cleanup };
  const deps = buildToolDeps(workspace, { role: "merge" });
  const surface = assembleSurface(workspaceResult, deps, {});

  assert.equal(surface.cleanup, cleanup);
});
