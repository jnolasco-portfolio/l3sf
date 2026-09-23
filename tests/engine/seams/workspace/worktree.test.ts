// Ticket 12 seam tests: `WorktreeWorkspace` (per-ticket git worktree
// isolation) + the dispatch workspace factory. The acceptance requires a
// WorktreeWorkspace to create a worktree under
// `<DSF_HOME>/.worktrees/<feature>/<NN>/`, apply a patch, commit, and have the
// commit exist only on the worktree's branch — never on the base branch — plus
// the policy gate applying inside the worktree unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runAgent, type ProviderDispatch } from "../../../../lib/engine/dispatch.ts";
import { run as spawnRun, type SpawnOptions } from "../../../../lib/engine/spawn.ts";
import { WorktreeWorkspace } from "../../../../lib/engine/seams/workspace/worktree.ts";
import { LocalWorkspace } from "../../../../lib/engine/seams/workspace/local.ts";
import { buildDispatchWorkspace } from "../../../../lib/engine/seams/workspace/factory.ts";
import {
  PolicyDeniedError,
  defaultPolicyGate,
} from "../../../../lib/engine/seams/policy-gate.ts";
import { isGitSha } from "../../../../lib/implement-analysis.ts";

function makeTempRepo(): { repo: string; baseSha: string } {
  const repo = mkdtempSync(join(tmpdir(), "dsf-worktree-test-"));
  execSync("git init -q", { cwd: repo });
  execSync('git config user.name "DSF Test"', { cwd: repo });
  execSync('git config user.email "dsf-test@example.com"', { cwd: repo });
  writeFileSync(join(repo, "README.md"), "hello\n", "utf8");
  execSync("git add -A && git commit -qm init", { cwd: repo });
  execSync("git branch -M main", { cwd: repo });
  const baseSha = execSync("git rev-parse HEAD", { cwd: repo }).toString().trim();
  return { repo, baseSha };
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

test("WorktreeWorkspace: creates the worktree, applies a patch, commits only to its branch", async () => {
  const { repo, baseSha } = makeTempRepo();
  const dsfHome = mkdtempSync(join(tmpdir(), "dsf-worktree-home-"));
  try {
    const ws = await WorktreeWorkspace.create({
      repoDir: repo,
      dsfHome,
      feature: "todo-app",
      nn: "12",
      baseBranch: "main",
    });
    // Rooted under <DSF_HOME>/.worktrees/<feature>/<NN> on a worktree branch.
    assert.equal(ws.path, join(dsfHome, ".worktrees", "todo-app", "12"));
    assert.match(ws.branch, /^dsf\/todo-app-12$/);

    await ws.applyPatch({ from: "README.md", to: "README.md", diff: README_PATCH });
    const commit = await ws.commit("worktree change for ticket 12");
    assert.ok(isGitSha(commit.sha), `commit SHA looks like a SHA: ${commit.sha}`);
    assert.ok(commit.files.includes("README.md"));

    // The base branch head is untouched; the recorded SHA IS the worktree
    // branch head (the "records the resulting SHA as the branch head" shape
    // the Engine validates via isGitSha).
    const mainHead = execSync("git rev-parse main", { cwd: repo }).toString().trim();
    assert.equal(mainHead, baseSha);
    const branchHead = execSync(`git rev-parse ${ws.branch}`, { cwd: repo }).toString().trim();
    assert.equal(branchHead, commit.sha);
    const containing = execSync(`git branch --contains ${commit.sha}`, { cwd: repo }).toString();
    assert.match(containing, new RegExp(ws.branch));
    assert.doesNotMatch(containing, /main/);
    // The base repo checkout does not see the change.
    assert.equal(execSync("git show HEAD:README.md", { cwd: repo }).toString(), "hello\n");
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(dsfHome, { recursive: true, force: true });
  }
});

test("WorktreeWorkspace: re-creating the same scope reuses the existing worktree", async () => {
  const { repo } = makeTempRepo();
  const dsfHome = mkdtempSync(join(tmpdir(), "dsf-worktree-reuse-"));
  try {
    const first = await WorktreeWorkspace.create({
      repoDir: repo,
      dsfHome,
      feature: "a",
      nn: "1",
      baseBranch: "main",
    });
    await first.applyPatch({ from: "README.md", to: "README.md", diff: README_PATCH });
    await first.commit("first pass");

    // A crashed run resumes in place: constructing the same scope again must
    // reuse the checkout (`git worktree add` would refuse the existing dir).
    const second = await WorktreeWorkspace.create({
      repoDir: repo,
      dsfHome,
      feature: "a",
      nn: "1",
      baseBranch: "main",
    });
    assert.equal(second.path, first.path);
    assert.ok((await second.readFile("README.md")).includes("world"));
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(dsfHome, { recursive: true, force: true });
  }
});

test("WorktreeWorkspace: the policy gate applies inside the worktree", async () => {
  const { repo } = makeTempRepo();
  const dsfHome = mkdtempSync(join(tmpdir(), "dsf-worktree-gate-"));
  try {
    const ws = await WorktreeWorkspace.create({
      repoDir: repo,
      dsfHome,
      feature: "todo-app",
      nn: "12",
      baseBranch: "main",
      policyGate: defaultPolicyGate({ allowCommands: ["git"] }),
    });
    // applyPatch/commit internally run `git ...` (allowlisted) -> allowed.
    await ws.applyPatch({ from: "README.md", to: "README.md", diff: README_PATCH });
    await ws.commit("gated change");
    // A non-allowlisted command is refused with a typed PolicyDeniedError.
    await assert.rejects(
      () => ws.run("npm", ["install"]),
      (err: unknown) => {
        assert.ok(err instanceof PolicyDeniedError);
        assert.match(err.message, /npm install/);
        return true;
      },
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(dsfHome, { recursive: true, force: true });
  }
});

test("buildDispatchWorkspace: worktree kind + ticket scope -> WorktreeWorkspace; otherwise LocalWorkspace", async () => {
  const { repo } = makeTempRepo();
  const dsfHome = mkdtempSync(join(tmpdir(), "dsf-factory-home-"));
  try {
    const worktree = await buildDispatchWorkspace({
      cwd: repo,
      dsfHome,
      workspaceConfig: { kind: "worktree", baseBranch: "main" },
      policyGate: defaultPolicyGate(undefined),
      ticketScope: { feature: "todo-app", nn: "12" },
    });
    assert.ok(worktree instanceof WorktreeWorkspace);
    assert.equal(worktree.path, join(dsfHome, ".worktrees", "todo-app", "12"));

    const local = await buildDispatchWorkspace({
      cwd: repo,
      dsfHome,
      workspaceConfig: { kind: "local" },
      policyGate: defaultPolicyGate(undefined),
    });
    assert.ok(local instanceof LocalWorkspace);
    assert.equal(local.path, repo);

    // A worktree config without a per-ticket scope cannot isolate the run ->
    // local fallback (the dispatch cannot name the worktree without a ticket).
    const fallback = await buildDispatchWorkspace({
      cwd: repo,
      dsfHome,
      workspaceConfig: { kind: "worktree" },
      policyGate: defaultPolicyGate(undefined),
    });
    assert.ok(fallback instanceof LocalWorkspace);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(dsfHome, { recursive: true, force: true });
  }
});

// Dispatch-level proof of the ticket's acceptance ("the dispatch primitive
// reads `dsf.config.json` `workspace.kind` and instantiates `LocalWorkspace`
// (default) or `WorktreeWorkspace` per ticket"): a role outside the subgraph
// set (so it routes through the dispatch's workspace construction) with a stub
// provider + spawner that captures the worker `cwd`.
const TRIAGE_ENVELOPE_JSON = JSON.stringify({
  operation_id: "op-001",
  ticket_id: ".scratch/dsf-v0/issues/01-triage.md",
  agent: "dsf-triage",
  status: "succeeded",
  proposed_state: "ready-to-spec",
  current_state_observed: "needs-triage",
  reason: "valid request",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2025-01-01T00:00:00Z",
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
      similarity_reason: "no similar tickets",
      recommended_action: "continue_investigation",
    },
  },
});

test("dispatch: workspace.kind from dsf.config.json drives LocalWorkspace vs WorktreeWorkspace", async () => {
  const { repo } = makeTempRepo();
  const dsfHome = mkdtempSync(join(tmpdir(), "dsf-dispatch-worktree-"));
  try {
    const provider: ProviderDispatch = {
      name: "stub",
      spawn: () => ({ command: "/bin/true", args: [] }),
    };
    let capturedCwd: string | undefined;
    const spawner = async (options: SpawnOptions) => {
      // The dispatch routes the worker subprocess AND the worktree's own
      // infrastructure through the same runner seam; run real `git` for the
      // worktree add, stub everything else with a canned envelope.
      if (options.command === "git") {
        return await spawnRun(options);
      }
      capturedCwd = options.cwd;
      return {
        stdout: `<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>`,
        stderr: "",
        exitCode: 0,
        durationMs: 1,
        killedByTimeout: false,
      };
    };

    // Default: no dsf.config.json -> LocalWorkspace rooted at the dispatch cwd.
    await runAgent({
      role: "nonexistent-role",
      prompt: "# ROLE override",
      cwd: repo,
      dsfHomeOverride: dsfHome,
      provider,
      spawner,
    });
    assert.equal(capturedCwd, repo);

    // Configured: workspace.kind=worktree + a per-ticket scope -> the worker
    // spawn is rooted inside <DSF_HOME>/.worktrees/<feature>/<NN>/.
    writeFileSync(
      join(repo, "dsf.config.json"),
      JSON.stringify({ workspace: { kind: "worktree", baseBranch: "main" } }),
      "utf8",
    );
    const envelope = await runAgent({
      role: "nonexistent-role",
      prompt: "# ROLE override",
      cwd: repo,
      dsfHomeOverride: dsfHome,
      ticketScope: { feature: "todo-app", nn: "12" },
      provider,
      spawner,
    });
    assert.equal(envelope.status, "succeeded");
    const worktreePath = join(dsfHome, ".worktrees", "todo-app", "12");
    assert.equal(capturedCwd, worktreePath);
    assert.ok(existsSync(worktreePath), "worktree checkout exists on disk");
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(dsfHome, { recursive: true, force: true });
  }
});