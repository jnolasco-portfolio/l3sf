// Bug 06 tests: `Repository.branchExists` and `Repository.isAncestor`.
// These two predicates are the basis of the merge-subgraph fallback that
// recognises "approved commit already on target" when the per-ticket
// implementation branch was never created (the local tracker path).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { GitRepository } from "../../../lib/engine/seams/repository/local.ts";

function makeRepo(): { repo: GitRepository; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-repo-bug06-"));
  execFileSync("git", ["init", "-q", "--initial-branch=main", dir], { stdio: "pipe" });
  execFileSync("git", ["-C", dir, "config", "user.email", "qa@l3sf"], { stdio: "pipe" });
  execFileSync("git", ["-C", dir, "config", "user.name", "qa"], { stdio: "pipe" });
  execFileSync("git", ["-C", dir, "commit", "--allow-empty", "-q", "-m", "init"], { stdio: "pipe" });
  return { repo: new GitRepository({ cwd: dir }), dir };
}

test("branchExists: false for a missing ref, true for main (Bug 06)", async () => {
  const { repo, dir } = makeRepo();
  try {
    assert.equal(await repo.branchExists("main"), true);
    assert.equal(await repo.branchExists("feat/does-not-exist"), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("isAncestor: older commit is ancestor of HEAD, bogus SHA is not (Bug 06)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-repo-bug06-"));
  try {
    execFileSync("git", ["init", "-q", "--initial-branch=main", dir], { stdio: "pipe" });
    execFileSync("git", ["-C", dir, "config", "user.email", "qa@l3sf"], { stdio: "pipe" });
    execFileSync("git", ["-C", dir, "config", "user.name", "qa"], { stdio: "pipe" });
    execFileSync("git", ["-C", dir, "commit", "--allow-empty", "-q", "-m", "first"], {
      stdio: "pipe",
    });
    const firstSha = execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { stdio: "pipe" })
      .toString()
      .trim();
    execFileSync("git", ["-C", dir, "commit", "--allow-empty", "-q", "-m", "second"], {
      stdio: "pipe",
    });
    const repo = new GitRepository({ cwd: dir });
    assert.equal(await repo.isAncestor(firstSha, "main"), true);
    assert.equal(await repo.isAncestor("0".repeat(40), "main"), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
