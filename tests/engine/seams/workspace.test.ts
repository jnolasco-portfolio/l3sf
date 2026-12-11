// Ticket 01 seam tests: `Workspace` + `LocalWorkspace`. The acceptance
// requires LocalWorkspace to round-trip a `readFile → applyPatch → gitDiff →
// commit` sequence in a real temp git repo, plus escape prevention and the
// policy-gate hook (the gate wraps every read/run/applyPatch call).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  LocalWorkspace,
  WorkspaceEscapeError,
} from "../../../lib/engine/seams/workspace/local.ts";
import {
  PolicyDeniedError,
  allowAllGate,
  type PolicyGate,
} from "../../../lib/engine/seams/policy-gate.ts";
import { evaluateVerdict } from "../../../lib/engine/seams/policy-gate.ts";
import { WorkspaceConfigSchema } from "../../../lib/engine/seams/workspace.ts";
import { WorktreeWorkspace } from "../../../lib/engine/seams/workspace/worktree.ts";

function makeWorktreeTempRepo(): { repo: string; baseSha: string } {
  const repo = mkdtempSync(join(tmpdir(), "l3sf-ws-head-"));
  execSync("git init -q", { cwd: repo });
  execSync('git config user.name "L3SF Test"', { cwd: repo });
  execSync('git config user.email "l3sf-test@example.com"', { cwd: repo });
  writeFileSync(join(repo, "README.md"), "hello\n", "utf8");
  execSync("git add -A && git commit -qm init", { cwd: repo });
  execSync("git branch -M main", { cwd: repo });
  const baseSha = execSync("git rev-parse HEAD", { cwd: repo }).toString().trim();
  return { repo, baseSha };
}

function makeTempGitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-workspace-test-"));
  execSync("git init -q", { cwd: dir });
  execSync('git config user.name "L3SF Test"', { cwd: dir });
  execSync('git config user.email "l3sf-test@example.com"', { cwd: dir });
  writeFileSync(join(dir, "README.md"), "hello\n", "utf8");
  execSync("git add -A && git commit -qm init", { cwd: dir });
  return dir;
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

test("LocalWorkspace: round-trips readFile → applyPatch → gitDiff → commit", async () => {
  const repo = makeTempGitRepo();
  try {
    const ws = new LocalWorkspace({ cwd: repo });

    // readFile
    assert.equal(await ws.readFile("README.md"), "hello\n");
    assert.equal(ws.path, repo);

    // applyPatch
    await ws.applyPatch({ from: "README.md", to: "README.md", diff: README_PATCH });
    assert.equal(await ws.readFile("README.md"), "hello\nworld\n");

    // gitDiff shows the working-tree change
    const diff = await ws.gitDiff();
    assert.match(diff, /README\.md/);
    assert.match(diff, /^\+world$/m);

    // commit returns a SHA + the touched files
    const commit = await ws.commit("docs: add world line");
    assert.match(commit.sha, /^[0-9a-f]{40}$/);
    assert.deepEqual(commit.files, ["README.md"]);

    // After commit the working tree is clean (git diff is empty)
    assert.equal(await ws.gitDiff(), "");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("LocalWorkspace: listFiles and searchContent work against the workspace root", async () => {
  const repo = makeTempGitRepo();
  try {
    writeFileSync(join(repo, "note.md"), "hello from a second file\n", "utf8");
    const ws = new LocalWorkspace({ cwd: repo });

    const files = await ws.listFiles();
    const names = files.map((f) => f.path);
    assert.ok(names.includes("README.md"), `README.md missing from ${names.join(",")}`);
    assert.ok(names.includes("note.md"), `note.md missing from ${names.join(",")}`);
    assert.ok(!names.includes(".git/config"), ".git must be pruned from listFiles");

    const hits = await ws.searchContent("hello", ".");
    assert.ok(hits.length >= 1, `expected a hit for "hello": ${hits.join(";")}`);
    assert.ok(hits[0]!.includes("README.md:1"));
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("LocalWorkspace: refuses paths that escape the workspace root", async () => {
  const repo = makeTempGitRepo();
  try {
    const ws = new LocalWorkspace({ cwd: repo });
    await assert.rejects(
      ws.readFile("/etc/passwd"),
      (err: unknown) => {
        assert.ok(err instanceof WorkspaceEscapeError);
        return true;
      },
    );
    await assert.rejects(
      ws.readFile("../outside.md"),
      (err: unknown) => {
        assert.ok(err instanceof WorkspaceEscapeError);
        return true;
      },
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("LocalWorkspace: run consults the policy gate and raises PolicyDeniedError on deny", async () => {
  const repo = makeTempGitRepo();
  try {
    const denyingGate: PolicyGate = {
      name: "deny-run",
      allow: (op) => {
        if (op.tool === "run") {
          return { allow: false, kind: "deny", reason: "no shell" };
        }
        return true;
      },
    };
    const ws = new LocalWorkspace({ cwd: repo, policyGate: denyingGate });
    await assert.rejects(
      ws.run("npm", ["test"]),
      (err: unknown) => {
        assert.ok(err instanceof PolicyDeniedError);
        assert.equal(err.kind, "deny");
        assert.match(err.message, /no shell/);
        return true;
      },
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("LocalWorkspace: run passes env + cwd through to the runner (test seam)", async () => {
  const repo = makeTempGitRepo();
  try {
    let captured: import("../../../lib/engine/spawn.ts").SpawnOptions | undefined;
    const ws = new LocalWorkspace({
      cwd: repo,
      runner: async (opts) => {
        captured = opts;
        return { stdout: "ok", stderr: "", exitCode: 0, durationMs: 1, killedByTimeout: false };
      },
    });
    const result = await ws.run("echo", ["hi"], { FOO: "bar" });
    assert.equal(result.stdout, "ok");
    assert.equal(captured!.command, "echo");
    assert.deepEqual(captured!.args, ["hi"]);
    assert.deepEqual(captured!.env, { FOO: "bar" });
    assert.equal(captured!.cwd, repo);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("Workspace seam: config schema validates kind/path/maxReadBytes and rejects unknown keys", () => {
  const parsed = WorkspaceConfigSchema.parse({ kind: "local", maxReadBytes: 1024 });
  assert.equal(parsed.kind, "local");
  assert.equal(parsed.maxReadBytes, 1024);
  assert.throws(() => WorkspaceConfigSchema.parse({ kind: "bogus" }));
  assert.throws(() => WorkspaceConfigSchema.parse({ nope: 1 }));
});

test("evaluateVerdict: normalizes allow-all gate to allowed, deny gate to refusal", () => {
  assert.equal(evaluateVerdict(allowAllGate, { tool: "run", command: "npm test" }).allowed, true);
  const deny: PolicyGate = {
    name: "deny-all",
    allow: () => ({ allow: false, kind: "deny", reason: "nope" }),
  };
  const verdict = evaluateVerdict(deny, { tool: "read_file", path: "/x" });
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.kind, "deny");
  assert.equal(verdict.reason, "nope");
});
// Regression (QA 2026-10-16-full, bug 04): `git apply` rejects a diff whose
// final line is unterminated (`corrupt patch at <tmp>:N`). Models routinely
// emit the `apply_patch` payload without a trailing newline, so the seam must
// normalise before writing the tempfile. Also covers modifying an existing
// *untracked* file — the operation the live refine run misdiagnosed as
// impossible.
test("LocalWorkspace.applyPatch: tolerates a diff with no trailing newline (untracked target)", async () => {
  const repo = makeTempGitRepo();
  try {
    const ws = new LocalWorkspace({ cwd: repo });
    // Untracked on purpose: never `git add`ed.
    writeFileSync(join(repo, "spec.md"), "alpha\nbeta\n", "utf8");

    const noTrailingNewline = [
      "--- a/spec.md",
      "+++ b/spec.md",
      "@@ -1,2 +1,2 @@",
      " alpha",
      "-beta",
      "+BETA",
    ].join("\n"); // deliberately no trailing "\n"

    await ws.applyPatch({ from: "spec.md", to: "spec.md", diff: noTrailingNewline });
    assert.equal(await ws.readFile("spec.md"), "alpha\nBETA\n");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

// Rerun ticket 13 (O2): the dispatch verb's T11 guards must evaluate
// against the tree the worker commits in. `workingHeadSha()` is the seam
// surface for that: the commit SHA at the workspace's root, `null` when the
// tree is not a git repo (guard no-ops).
test("Workspace.workingHeadSha: LocalWorkspace resolves its root's HEAD; null off-repo", async () => {
  const repo = makeTempGitRepo();
  const offRepo = mkdtempSync(join(tmpdir(), "l3sf-offrepo-"));
  try {
    const ws = new LocalWorkspace({ cwd: repo });
    const expected = execSync("git rev-parse HEAD", { cwd: repo, encoding: "utf8" }).trim();
    assert.equal(await ws.workingHeadSha(), expected);

    const off = new LocalWorkspace({ cwd: offRepo });
    assert.equal(await off.workingHeadSha(), null);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(offRepo, { recursive: true, force: true });
  }
});

// Ticket `t11-commit-completeness/01`: `workingTreeStatus()` is the seam
// surface for the T11 commit-completeness guard — the paths the tree carries
// that HEAD does not. `null` means "cannot evaluate" (non-git tree, denied
// command); an empty list means the tree is clean.
test("Workspace.workingTreeStatus: LocalWorkspace lists the tree's uncommitted paths; null off-repo", async () => {
  const repo = makeTempGitRepo();
  const offRepo = mkdtempSync(join(tmpdir(), "l3sf-offrepo-"));
  try {
    const ws = new LocalWorkspace({ cwd: repo });
    assert.deepEqual(await ws.workingTreeStatus(), []);

    mkdirSync(join(repo, "tests"), { recursive: true });
    writeFileSync(join(repo, "tests", "server.test.ts"), "test\n", "utf8");
    writeFileSync(join(repo, "README.md"), "changed\n", "utf8");
    const status = await ws.workingTreeStatus();
    assert.ok(status !== null);
    const paths = status.map((e) => e.path).sort();
    assert.deepEqual(paths, ["README.md", "tests/server.test.ts"]);
    const tracked = status.find((e) => e.path === "README.md");
    assert.equal(tracked?.tracked, true);
    const untracked = status.find((e) => e.path === "tests/server.test.ts");
    assert.equal(untracked?.tracked, false);

    const off = new LocalWorkspace({ cwd: offRepo });
    assert.equal(await off.workingTreeStatus(), null);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(offRepo, { recursive: true, force: true });
  }
});

test("Workspace.workingTreeStatus: a policy that denies git status yields null", async () => {
  const repo = makeTempGitRepo();
  try {
    const denyStatus: PolicyGate = {
      name: "deny-git-status",
      allow: (op) =>
        op.command === "git status --porcelain"
          ? { allow: false, kind: "deny", reason: "git status is not allowlisted" }
          : true,
    };
    const ws = new LocalWorkspace({ cwd: repo, policyGate: denyStatus });
    assert.equal(await ws.workingTreeStatus(), null);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("Workspace.workingTreeStatus: WorktreeWorkspace reads the worktree's tree, not the main repo's", async () => {
  const { repo } = makeWorktreeTempRepo();
  try {
    const ws = await WorktreeWorkspace.create({
      repoDir: repo,
      l3sfHome: repo,
      feature: "treestatus",
      nn: "01",
    });
    assert.deepEqual(await ws.workingTreeStatus(), []);

    await ws.writeFile("CHANGE.md", "worktree change\n");
    const status = await ws.workingTreeStatus();
    assert.ok(status !== null);
    assert.deepEqual(
      status.map((e) => e.path),
      ["CHANGE.md"],
    );

    // The main repo's tree does not carry the worktree's file — the guard
    // must see the worktree's tree, not the dispatch cwd's.
    const main = new LocalWorkspace({ cwd: repo });
    const mainStatus = await main.workingTreeStatus();
    assert.ok(mainStatus !== null);
    assert.equal(
      mainStatus.some((e) => e.path === "CHANGE.md"),
      false,
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("Workspace.workingHeadSha: WorktreeWorkspace resolves the worktree's HEAD, not the main repo's", async () => {
  const { repo, baseSha } = makeWorktreeTempRepo();
  try {
    const ws = await WorktreeWorkspace.create({
      repoDir: repo,
      l3sfHome: repo,
      feature: "headsha",
      nn: "01",
    });
    // A fresh worktree's HEAD is the split-point commit.
    assert.equal(await ws.workingHeadSha(), baseSha);

    // A commit inside the worktree moves the worker tree's HEAD while the
    // main repo's stays behind — the exact divergence the guards must see.
    await ws.writeFile("CHANGE.md", "worktree change\n");
    await ws.commit("worktree commit");
    const worktreeSha = execSync("git rev-parse HEAD", { cwd: ws.path, encoding: "utf8" }).trim();
    assert.notEqual(worktreeSha, baseSha);
    assert.equal(await ws.workingHeadSha(), worktreeSha);
    const mainHead = execSync("git rev-parse HEAD", { cwd: repo, encoding: "utf8" }).trim();
    assert.equal(mainHead, baseSha);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("LocalWorkspace: readFile on a directory answers what it is instead of throwing EISDIR", async () => {
  // A survey of a repository WILL read a directory — "what is in here" is
  // the first question a role asks. `readFile` on one used to throw
  // `EISDIR: illegal operation on a directory, read`, which reads as the
  // tool failing rather than as an answer about the path, and a role that
  // cannot tell the two apart retries and then gives up.
  const dir = makeTempGitRepo();
  try {
    mkdirSync(join(dir, "src", "deep"), { recursive: true });
    writeFileSync(join(dir, "src", "deep", "a.ts"), "export const a = 1;\n", "utf8");
    const ws = new LocalWorkspace({ cwd: dir });
    const out = await ws.readFile("src/deep");
    assert.match(
      out,
      /is a directory, not a file/,
      "the answer must say what the path is",
    );
    assert.match(
      out,
      /search_files/,
      "the answer must say how to list it",
    );
    // A file is still a file.
    assert.equal(
      await ws.readFile("src/deep/a.ts"),
      "export const a = 1;\n",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("LocalWorkspace: readFile on a missing path still throws", async () => {
  // A missing file is a different answer from a directory: the role asked
  // for a file that is not there, and that is worth an error.
  const dir = makeTempGitRepo();
  try {
    const ws = new LocalWorkspace({ cwd: dir });
    await assert.rejects(() => ws.readFile("no-such-file.ts"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
