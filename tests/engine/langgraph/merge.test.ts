// Merge subgraph tests (ticket 09). Direct subgraph invocation with stub
// Repository validates the deterministic merge node, the envelope emit, and
// the replay-cassette routing. Covers: known-good merge (T28 path), guard
// failure (T29 path), merge conflict (T29 path), and runAgent routing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";

import { buildMergeSubgraph } from "../../../lib/engine/langgraph/subgraphs/merge.ts";
import type { MergeAnalysis } from "../../../lib/merge-analysis.ts";
import type { Repository, MergeResult, CreateBranchResult } from "../../../lib/engine/seams/repository.ts";
import { runAgent } from "../../../lib/engine/dispatch.ts";
import { allGuardsPassed, MERGE_GUARDS } from "../../../lib/merge-analysis.ts";

const FIXTURE_COMMIT_SHA = "abc123def4567890abc123def4567890abc123de";
const FIXTURE_MERGE_SHA = "def4567890abcdef1234567890abcdef12345678";

// ---- Helper stub repositories ----------------------------------------------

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
    // The Repository interface grew branchExists / isAncestor under
    // Bug 06 fix in lib/engine/langgraph/subgraphs/merge.ts. The
    // stub defaults are the common path: the source branch exists
    // (so the merge subgraph takes the normal merge() path) and the
    // approved commit is not an ancestor of the target yet (so the
    // already-merged branch is not exercised). Tests that need to
    // exercise either path should override these.
    async branchExists(): Promise<boolean> {
      return true;
    },
    async isAncestor(): Promise<boolean> {
      return false;
    },
    async merge(branch: string, into?: string): Promise<MergeResult> {
      if (opts.merged) {
        return { merged: true, sha: opts.mergeSha ?? FIXTURE_MERGE_SHA };
      }
      return {
        merged: false,
        conflict: opts.conflict === true,
        reason: opts.reason ?? "merge failed",
      };
    },
  };
}

function makeFailingGuards(): MergeAnalysis["guard_checks"] {
  return MERGE_GUARDS.map((guard, idx) => ({
    guard,
    status: idx === 0 ? "failed" as const : "passed" as const,
    notes: idx === 0 ? "target branch is not the configured base" : `${guard} validated`,
  }));
}

function makeAllPassedGuards(): MergeAnalysis["guard_checks"] {
  return MERGE_GUARDS.map((guard) => ({
    guard,
    status: "passed" as const,
    notes: `${guard} validated`,
  }));
}

// ---- Test suite -------------------------------------------------------------

test("merge subgraph: known-good merge produces merged envelope (T28 path)", async () => {
  const repository = makeStubRepository({
    merged: true,
    mergeSha: FIXTURE_MERGE_SHA,
  });
  const graph = buildMergeSubgraph({
    repository,
    sourceBranch: "feat/ticket-09",
    targetBranch: "main",
    approvedCommitSha: FIXTURE_COMMIT_SHA,
    mergeStrategy: "merge",
    guardChecks: makeAllPassedGuards(),
  });
  const result = await graph.invoke({
    role: "merge",
    prompt: "merge ticket-09",
    cwd: "/tmp/l3sf-sandbox",
    operation_id: "op-merge-1",
  });

  assert.notStrictEqual(result.envelope, null, "envelope must be present");
  const envelope = result.envelope as any;
  assert.equal(envelope.kind, "merge");
  assert.equal(envelope.agent, "l3sf-merge");
  assert.equal(envelope.status, "succeeded");
  assert.equal(envelope.proposed_state, "done");
  assert.equal(envelope.current_state_observed, "ready-to-merge");

  const analysis = envelope.merge_analysis as MergeAnalysis;
  assert.equal(analysis.result, "merged");
  assert.equal(analysis.source_branch, "feat/ticket-09");
  assert.equal(analysis.target_branch, "main");
  assert.equal(analysis.approved_commit_sha, FIXTURE_COMMIT_SHA);
  assert.equal(analysis.merge_strategy, "merge");
  assert.equal(analysis.conflict_detected, false);
  assert.ok(Array.isArray(analysis.guard_checks));
  assert.equal(allGuardsPassed(analysis.guard_checks), true);
  assert.notStrictEqual(analysis.merge_record, null);
  assert.equal(analysis.merge_record!.merge_commit_sha, FIXTURE_MERGE_SHA);
});

test("merge subgraph: failed guard routes to human_decision_required (T29 path)", async () => {
  const repository = makeStubRepository({ merged: true, mergeSha: FIXTURE_MERGE_SHA });
  const graph = buildMergeSubgraph({
    repository,
    sourceBranch: "feat/ticket-09",
    targetBranch: "wrong-branch",
    approvedCommitSha: FIXTURE_COMMIT_SHA,
    guardChecks: makeFailingGuards(),
  });
  const result = await graph.invoke({
    role: "merge",
    prompt: "merge ticket-09",
    cwd: "/tmp/l3sf-sandbox",
    operation_id: "op-merge-2",
  });

  const envelope = result.envelope as any;
  assert.equal(envelope.kind, "merge");
  assert.equal(envelope.proposed_state, "awaiting-human-decision");

  const analysis = envelope.merge_analysis as MergeAnalysis;
  assert.equal(analysis.result, "human_decision_required");
  assert.equal(allGuardsPassed(analysis.guard_checks), false);
  assert.equal(analysis.merge_record, null);
});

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

test("merge subgraph: missing repository option throws a clear error", () => {
  assert.throws(
    () => buildMergeSubgraph({} as any),
    /Repository seam/,
    "must throw when no repository is provided",
  );
});

test("merge subgraph: runAgent({role:'merge', repository}) routing returns Envelope (kind merge)", async () => {
  const repository = makeStubRepository({
    merged: true,
    mergeSha: FIXTURE_MERGE_SHA,
  });
  const envelope = await runAgent({
    role: "merge",
    prompt: "merge ticket-09",
    repository,
    cwd: "/tmp/l3sf-sandbox",
  });
  assert.notStrictEqual(envelope, null);
  assert.equal(envelope.kind, "merge");
  assert.equal(envelope.proposed_state, "done");
});

test("merge subgraph: end-to-end real git repo — successful merge", async () => {
  // Create a temp git repo with two branches and merge them.
  const repoDir = mkdtempSync(join(tmpdir(), "l3sf-merge-test-"));
  try {
    execSync("git init", { cwd: repoDir, stdio: "ignore" });
    execSync("git config user.email 'test@example.com'", { cwd: repoDir, stdio: "ignore" });
    execSync("git config user.name 'Test User'", { cwd: repoDir, stdio: "ignore" });

    // Initial commit on main.
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(repoDir, "README.md"), "# Initial\n");
    execSync("git add README.md", { cwd: repoDir, stdio: "ignore" });
    execSync("git commit -m 'initial commit'", { cwd: repoDir, stdio: "ignore" });
    execSync("git branch -M main", { cwd: repoDir, stdio: "ignore" });

    // Create a feature branch with a new commit.
    execSync("git checkout -b feat/ticket-09", { cwd: repoDir, stdio: "ignore" });
    writeFileSync(join(repoDir, "feature.ts"), "export const x = 1;\n");
    execSync("git add feature.ts", { cwd: repoDir, stdio: "ignore" });
    const featSha = execSync("git rev-parse HEAD", { cwd: repoDir }).toString().trim();

    // Real git-backed Repository (inline implementation for the test).
    const repository: Repository = {
      path: repoDir,
      async createBranch(name: string, baseBranch?: string): Promise<CreateBranchResult> {
        execSync(`git checkout ${baseBranch ?? "main"}`, { cwd: repoDir, stdio: "ignore" });
        execSync(`git checkout -b ${name}`, { cwd: repoDir, stdio: "ignore" });
        return { name, baseSha: featSha };
      },
      // Bug 06 interface — the test created `feat/ticket-09` (line
      // above), so branchExists reports true. The approved commit
      // (featSha) was authored on the source branch, so it is not an
      // ancestor of `main` yet at the merge call.
      async branchExists(branch: string): Promise<boolean> {
        const code = execSync(
          `git show-ref --verify --quiet refs/heads/${branch}; echo $?`,
          { cwd: repoDir, stdio: ["ignore", "pipe", "ignore"] },
        ).toString().trim();
        return code === "0";
      },
      async isAncestor(sha: string, ref: string): Promise<boolean> {
        const code = execSync(
          // `git merge-base --is-ancestor <sha> <ref>` exits 0 when true, 1 when false.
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
      sourceBranch: "feat/ticket-09",
      targetBranch: "main",
      approvedCommitSha: featSha,
      mergeStrategy: "merge",
      guardChecks: makeAllPassedGuards(),
    });
    const result = await graph.invoke({
      role: "merge",
      prompt: "merge ticket-09",
      cwd: repoDir,
      operation_id: "op-merge-e2e-1",
    });

    const envelope = result.envelope as any;
    assert.equal(envelope.kind, "merge");
    const analysis = envelope.merge_analysis as MergeAnalysis;
    assert.equal(analysis.result, "merged");
    assert.notStrictEqual(analysis.merge_record, null);
    assert.match(analysis.merge_record!.merge_commit_sha, /^[0-9a-f]{7,40}$/);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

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

    // T29 still requires `merge-record` evidence: the refused merge emits a
    // write-up artifact (no merge happened, so no SHA).
    assert.equal(envelope.output_artifacts.length, 1);
    assert.equal(envelope.output_artifacts[0].type, "merge-record");
    assert.equal(envelope.output_artifacts[0].sha, undefined);
    assert.equal(envelope.evidence_refs.length, 1);
    assert.equal(envelope.evidence_refs[0].artifact_id, envelope.output_artifacts[0].artifact_id);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

// ---- Production wiring tests (2026-09-25 sweep: Repository seam was never
// resolved on the production path; the dispatch verb left `input.repository`
// undefined and the merge refused with SPAWN_FAILED) -------------------------

test("merge subgraph: production record context flows into merge_record and the emitted evidence", async () => {
  const repository = makeStubRepository({
    merged: true,
    mergeSha: FIXTURE_MERGE_SHA,
  });
  const graph = buildMergeSubgraph({
    repository,
    sourceBranch: "feat/todo-app/02",
    targetBranch: "master",
    approvedCommitSha: FIXTURE_COMMIT_SHA,
    ticketId: ".scratch/todo-app/issues/02-clear-done-todos.md",
    reviewArtifactId: "review-t02-v1",
    verificationArtifactId: "verification-t02",
    humanApprovalId: "approval-t02",
    guardChecks: makeAllPassedGuards(),
  });
  const result = await graph.invoke({
    role: "merge",
    prompt: "merge todo-app/02",
    cwd: "/tmp/l3sf-sandbox",
    operation_id: "op-merge-ctx",
  });

  const envelope = result.envelope as any;
  const analysis = envelope.merge_analysis as MergeAnalysis;
  assert.equal(analysis.merge_record!.ticket_id, ".scratch/todo-app/issues/02-clear-done-todos.md");
  assert.equal(analysis.merge_record!.review_artifact_id, "review-t02-v1");
  assert.equal(analysis.merge_record!.verification_artifact_id, "verification-t02");
  assert.equal(analysis.merge_record!.human_approval_id, "approval-t02");

  // The T28 evidence gate resolves the evidence ref against the artifact.
  const artifactId = `merge-${FIXTURE_MERGE_SHA}`;
  assert.equal(envelope.output_artifacts.length, 1);
  assert.equal(envelope.output_artifacts[0].type, "merge-record");
  assert.equal(envelope.output_artifacts[0].artifact_id, artifactId);
  assert.equal(envelope.evidence_refs.length, 1);
  assert.equal(envelope.evidence_refs[0].artifact_id, artifactId);
  assert.equal(envelope.ticket_id, ".scratch/todo-app/issues/02-clear-done-todos.md");
});

test("merge subgraph: runAgent without input.repository auto-resolves a GitRepository and derives branches from ticketScope", async () => {
  const repoDir = mkdtempSync(join(tmpdir(), "l3sf-merge-autorepo-"));
  try {
    const { writeFileSync } = await import("node:fs");
    execSync("git init", { cwd: repoDir, stdio: "ignore" });
    execSync("git config user.email 'test@example.com'", { cwd: repoDir, stdio: "ignore" });
    execSync("git config user.name 'Test User'", { cwd: repoDir, stdio: "ignore" });

    // Base commit on `master` (the fixture's default branch — no l3sf.config.json,
    // so target falls back to the repo's current branch).
    writeFileSync(join(repoDir, "README.md"), "# init\n");
    execSync("git add README.md", { cwd: repoDir, stdio: "ignore" });
    execSync("git commit -m 'init'", { cwd: repoDir, stdio: "ignore" });
    execSync("git branch -M master", { cwd: repoDir, stdio: "ignore" });

    // The ticket's implementation branch, named by the passed ticketScope.
    execSync("git checkout -b feat/todo-app/02", { cwd: repoDir, stdio: "ignore" });
    writeFileSync(join(repoDir, "feature.ts"), "export const x = 1;\n");
    execSync("git add feature.ts", { cwd: repoDir, stdio: "ignore" });
    execSync("git commit -m 'feat: implement clear-done'", { cwd: repoDir, stdio: "ignore" });
    execSync("git checkout master", { cwd: repoDir, stdio: "ignore" });

    const envelope = await runAgent({
      role: "merge",
      prompt: "merge todo-app/02",
      cwd: repoDir,
      ticketScope: { feature: "todo-app", nn: "02" },
      approvedCommitSha: FIXTURE_COMMIT_SHA,
    });

    assert.equal(envelope.kind, "merge");
    assert.equal(envelope.status, "succeeded");
    assert.equal(envelope.proposed_state, "done");
    const analysis = envelope.merge_analysis as MergeAnalysis;
    assert.equal(analysis.result, "merged");
    assert.equal(analysis.source_branch, "feat/todo-app/02");
    assert.equal(analysis.target_branch, "master");
    assert.match(analysis.merge_record!.merge_commit_sha, /^[0-9a-f]{40}$/);

    // The git merge actually happened: master now points at a merge commit
    // (`--no-ff` ⇒ two parents) that equals the recorded sha.
    const head = execSync("git rev-parse master", { cwd: repoDir }).toString().trim();
    assert.equal(head, analysis.merge_record!.merge_commit_sha);
    const parentCount = execSync(`git rev-list --parents -n 1 ${head}`, { cwd: repoDir })
      .toString().trim().split(/\s+/).length;
    assert.equal(parentCount, 3, "merge commit must have two parents");

    // The evidence ref resolves against the emitted merge-record artifact.
    assert.equal(envelope.output_artifacts.length, 1);
    assert.equal(envelope.output_artifacts[0]!.artifact_id, `merge-${head}`);
    assert.equal(envelope.evidence_refs[0]!.artifact_id, `merge-${head}`);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test("merge subgraph: auto-repo merge conflict routes to T29 and restores the original branch", async () => {
  const repoDir = mkdtempSync(join(tmpdir(), "l3sf-merge-autorepo-conflict-"));
  try {
    const { writeFileSync } = await import("node:fs");
    execSync("git init", { cwd: repoDir, stdio: "ignore" });
    execSync("git config user.email 'test@example.com'", { cwd: repoDir, stdio: "ignore" });
    execSync("git config user.name 'Test User'", { cwd: repoDir, stdio: "ignore" });

    writeFileSync(join(repoDir, "shared.txt"), "line 1\nline 2\nline 3\n");
    execSync("git add shared.txt", { cwd: repoDir, stdio: "ignore" });
    execSync("git commit -m 'initial'", { cwd: repoDir, stdio: "ignore" });
    execSync("git branch -M master", { cwd: repoDir, stdio: "ignore" });

    // Feature branch diverges shared.txt; master diverges it in the opposite
    // direction so the merge really conflicts.
    execSync("git checkout -b feat/todo-app/02", { cwd: repoDir, stdio: "ignore" });
    writeFileSync(join(repoDir, "shared.txt"), "line 1 (feature)\nline 2\nline 3\n");
    execSync("git add shared.txt", { cwd: repoDir, stdio: "ignore" });
    execSync("git commit -m 'feature change'", { cwd: repoDir, stdio: "ignore" });
    execSync("git checkout master", { cwd: repoDir, stdio: "ignore" });
    writeFileSync(join(repoDir, "shared.txt"), "line 1\nline 2 (master)\nline 3\n");
    execSync("git add shared.txt", { cwd: repoDir, stdio: "ignore" });
    execSync("git commit -m 'master change'", { cwd: repoDir, stdio: "ignore" });

    const envelope = await runAgent({
      role: "merge",
      prompt: "merge conflicting ticket",
      cwd: repoDir,
      ticketScope: { feature: "todo-app", nn: "02" },
      approvedCommitSha: FIXTURE_COMMIT_SHA,
    });

    assert.equal(envelope.kind, "merge");
    assert.equal(envelope.status, "human_decision_required");
    assert.equal(envelope.proposed_state, "awaiting-human-decision");
    const analysis = envelope.merge_analysis as MergeAnalysis;
    assert.equal(analysis.result, "human_decision_required");
    assert.equal(analysis.conflict_detected, true);
    assert.equal(analysis.merge_record, null);

    // T29 evidence: the refusal write-up artifact is present and referenced.
    assert.equal(envelope.output_artifacts.length, 1);
    assert.equal(envelope.output_artifacts[0]!.type, "merge-record");
    assert.equal(envelope.evidence_refs.length, 1);
    assert.equal(envelope.evidence_refs[0]!.artifact_id, envelope.output_artifacts[0]!.artifact_id);

    // The repo is restored to the pre-merge branch on the working tree.
    const branch = execSync("git rev-parse --abbrev-ref HEAD", { cwd: repoDir })
      .toString().trim();
    assert.equal(branch, "master");
    const status = execSync("git status --porcelain", { cwd: repoDir }).toString().trim();
    assert.equal(status, "", "failed merge must leave a clean working tree");
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});
