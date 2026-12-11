// Tests for `lib/git-toplevel.ts`: `resolveGitToplevel` and `ensureGitToplevel`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

import { ensureGitToplevel, resolveGitToplevel } from "../lib/git-toplevel.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-git-toplevel-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

function initGitRepo(dir: string): void {
  spawnSync("git", ["init", "-q"], { cwd: dir });
  spawnSync(
    "git",
    [
      "-c",
      "user.email=t@t",
      "-c",
      "user.name=t",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "init",
    ],
    {
      cwd: dir,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@t",
        GIT_AUTHOR_COMMITTER_NAME: "t",
        GIT_AUTHOR_COMMITTER_EMAIL: "t@t",
      },
    },
  );
}

test("resolveGitToplevel: returns the toplevel when inside a git repo", () => {
  const dir = makeTempDir();
  try {
    initGitRepo(dir);
    const result = resolveGitToplevel(dir);
    assert.equal(result, dir);
  } finally {
    cleanup();
  }
});

test("resolveGitToplevel: returns null when not inside a git repo", () => {
  const dir = makeTempDir();
  try {
    const result = resolveGitToplevel(dir);
    assert.equal(result, null);
  } finally {
    cleanup();
  }
});

test("ensureGitToplevel: returns existing toplevel when already in a git repo", () => {
  const dir = makeTempDir();
  try {
    initGitRepo(dir);
    const result = ensureGitToplevel(dir);
    assert.equal(result, dir);
  } finally {
    cleanup();
  }
});

test("ensureGitToplevel: calls git init and returns the toplevel when not in a repo", () => {
  const dir = makeTempDir();
  try {
    const result = ensureGitToplevel(dir);
    assert.equal(result, dir);
    // Verify .git was created.
    const status = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    assert.equal(status.stdout.trim(), "true");
  } finally {
    cleanup();
  }
});
