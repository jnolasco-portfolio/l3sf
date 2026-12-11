// Merge conflict subgraph tests (ticket 09). Direct subgraph invocation validates
// the merge conflict detection path (T29) with a stub repository and a real git repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";

import { buildMergeSubgraph } from "../../../lib/engine/langgraph/subgraphs/merge.ts";
import type { MergeAnalysis } from "../../../lib/merge-analysis.ts";
import type { Repository, MergeResult, CreateBranchResult } from "../../../lib/engine/seams/repository.ts";
import { allGuardsPassed } from "../../../lib/merge-analysis.ts";

const FIXTURE_COMMIT_SHA = "abc123def4567890abc123def4567890abc123de";

function makeStubRepository(opts: {
  merged: boolean;
  mergeSha?: string;
  conflict?: boolean;
  reason?: string;
}): Repository {
  return {
    path: "/tmp/stub-repo",
    async createBranch(name: string, baseBranch?: string): Promise<CreateBranchResult> {
      return { name, baseSha: FIXTURE_COMMIT_SHA };
    },
    // Bug 06 interface — see tests/engine/langgraph/merge.test.ts
    // for the rationale; same defaults: source exists, approved
    // commit is not an ancestor of target yet.
    async branchExists(): Promise<boolean> {
      return true;
    },
    async isAncestor(): Promise<boolean> {
      return false;
    },
    async merge(branch: string, into?: string): Promise<MergeResult> {
      if (opts.merged) {
        return { merged: true, sha: opts.mergeSha ?? "def4567890abcdef1234567890abcdef12345678" };
      }
      return {
        merged: false,
        conflict: opts.conflict === true,
        reason: opts.reason ?? "merge failed",
      };
    },
  };
}

function makeAllPassedGuards(): MergeAnalysis["guard_checks"] {
  return [
    { guard: "target_branch_correct", status: "passed", notes: "target_branch_correct validated" },
    { guard: "approved_commit_current", status: "passed", notes: "approved_commit_current validated" },
    { guard: "human_merge_approval_valid", status: "passed", notes: "human_merge_approval_valid validated" },
    { guard: "review_approval_valid", status: "passed", notes: "review_approval_valid validated" },
    { guard: "verification_evidence_valid", status: "passed", notes: "verification_evidence_valid validated" },
    { guard: "no_unresolved_blocking_findings", status: "passed", notes: "no_unresolved_blocking_findings validated" },
    { guard: "merge_strategy_authorized", status: "passed", notes: "merge_strategy_authorized validated" },
    { guard: "branch_protection_satisfied", status: "passed", notes: "branch_protection_satisfied validated" },
  ];
}

// Stub conflict test
test("merge subgraph: conflict_detected routes to human_decision_required (T29 path)", async () => {
  const repository = makeStubRepository({
    merged: false,
    conflict: true,
    reason: "CONFLICT: file.txt",
  });
  const graph = buildMergeSubgraph({
    repository,
    sourceBranch: "feat/conflicting",
    targetBranch: "main",
    approvedCommitSha: FIXTURE_COMMIT_SHA,
    guardChecks: makeAllPassedGuards(),
  });
  const result = await graph.invoke({
    role: "merge",
    prompt: "merge conflicting",
    cwd: "/tmp/l3sf-sandbox",
    operation_id: "op-merge-3",
  });

  const envelope = result.envelope as any;
  assert.equal(envelope.kind, "merge");
  assert.equal(envelope.proposed_state, "awaiting-human-decision");

  const analysis = envelope.merge_analysis as MergeAnalysis;
  assert.equal(analysis.result, "human_decision_required");
  assert.equal(analysis.conflict_detected, true);
  assert.equal(analysis.merge_record, null);
});

// Real git repo conflict test
test("merge subgraph: end-to-end real git repo — conflict routes to T29", async () => {
  const repoDir = mkdtempSync(join(tmpdir(), "l3sf-merge-conflict-test-"));
  try {
    execSync("git init", { cwd: repoDir, stdio: "ignore" });
    execSync("git config user.email 'test@example.com'", { cwd: repoDir, stdio: "ignore" });
    execSync("git config user.name 'Test User'", { cwd: repoDir, stdio: "ignore" });

    const { writeFileSync } = await import("node:fs");

    // Initial commit on main with shared.txt.
    writeFileSync(join(repoDir, "shared.txt"), "line 1\nline 2\nline 3\n");
    execSync("git add shared.txt", { cwd: repoDir, stdio: "ignore" });
    execSync("git commit -m 'initial commit'", { cwd: repoDir, stdio: "ignore" });
    execSync("git branch -M main", { cwd: repoDir, stdio: "ignore" });

    // Feature branch diverges shared.txt.
    execSync("git checkout -b feat/conflicting", { cwd: repoDir, stdio: "ignore" });
    writeFileSync(join(repoDir, "shared.txt"), "line 1 (feature)\nline 2\nline 3\n");
    execSync("git add shared.txt", { cwd: repoDir, stdio: "ignore" });
    execSync("git commit -m 'feature change'", { cwd: repoDir, stdio: "ignore" });

    // Main branch also diverges shared.txt.
    execSync("git checkout main", { cwd: repoDir, stdio: "ignore" });
    writeFileSync(join(repoDir, "shared.txt"), "line 1\nline 2 (main)\nline 3\n");
    execSync("git add shared.txt", { cwd: repoDir, stdio: "ignore" });
    execSync("git commit -m 'main change'", { cwd: repoDir, stdio: "ignore" });

    const repository: Repository = {
      path: repoDir,
      async createBranch(): Promise<CreateBranchResult> {
        return { name: "feat/conflicting", baseSha: "x".repeat(40) };
      },
      async branchExists(branch: string): Promise<boolean> {
        const code = execSync(
          `git show-ref --verify --quiet refs/heads/${branch}; echo $?`,
          { cwd: repoDir, stdio: ["ignore", "pipe", "ignore"] },
        ).toString().trim();
        return code === "0";
      },
      async isAncestor(sha: string, ref: string): Promise<boolean> {
        const code = execSync(
          `(git merge-base --is-ancestor ${sha} ${ref} && echo y) || echo n`,
          { cwd: repoDir, stdio: ["ignore", "pipe", "ignore"] },
        ).toString().trim();
        return code === "y";
      },
      async merge(branch: string, into?: string): Promise<MergeResult> {
        const target = into ?? "main";
        try {
          execSync(`git checkout ${target}`, { cwd: repoDir, stdio: "ignore" });
          execSync(`git merge --no-ff ${branch}`, { cwd: repoDir, stdio: "ignore" });
          const sha = execSync("git rev-parse HEAD", { cwd: repoDir }).toString().trim();
          return { merged: true, sha };
        } catch (err) {
          // Reset to a clean state to leave the repo consistent.
          try {
            execSync("git merge --abort", { cwd: repoDir, stdio: "ignore" });
          } catch {
            // ignore
          }
          return {
            merged: false,
            conflict: true,
            reason: err instanceof Error ? err.message : String(err),
          };
        }
      },
    };

    const graph = buildMergeSubgraph({
      repository,
      sourceBranch: "feat/conflicting",
      targetBranch: "main",
      approvedCommitSha: "abc123def4567890abc123def4567890abc123de",
      guardChecks: makeAllPassedGuards(),
    });
    const result = await graph.invoke({
      role: "merge",
      prompt: "merge conflicting",
      cwd: repoDir,
      operation_id: "op-merge-e2e-2",
    });

    const envelope = result.envelope as any;
    assert.equal(envelope.kind, "merge");
    const analysis = envelope.merge_analysis as MergeAnalysis;
    assert.equal(analysis.result, "human_decision_required");
    assert.equal(analysis.conflict_detected, true);
    assert.equal(analysis.merge_record, null);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});
