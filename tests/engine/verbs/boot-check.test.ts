import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const CLI_PATH = join(PROJECT_ROOT, "bin", "dsf.ts");
const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsf-boot-check-verb-"));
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

function initGitRepoWithFiles(
  dir: string,
  files: Record<string, string>,
): void {
  spawnSync("git", ["init", "-q"], { cwd: dir });
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
  spawnSync("git", ["add", "."], { cwd: dir });
  spawnSync(
    "git",
    [
      "-c",
      "user.email=t@t",
      "-c",
      "user.name=t",
      "commit",
      "-q",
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

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runDsf(...args: string[]): CliResult {
  const result = spawnSync(TSX_BIN, [CLI_PATH, ...args], {
    encoding: "utf8",
    cwd: PROJECT_ROOT,
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

test("boot-check: ready in a scaffolded project (exit 0, kind: ready)", () => {
  const dir = makeTempDir();
  try {
    initGitRepoWithFiles(dir, {
      "AGENTS.md": "## Agent skills\n\nstub\n",
      ".opencode/agents/dsf-orchestrator.md": "# stub\n",
      "docs/agents/issue-tracker.md": "# Issue tracker: Local Markdown\n\nstub\n",
    });
    const result = runDsf("boot-check", `--cwd=${dir}`);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const parsed = JSON.parse(result.stdout.trim());
    assert.equal(parsed.kind, "ready");
  } finally {
    cleanup();
  }
});

test("boot-check: refused missing-scaffold when AGENTS.md is absent", () => {
  const dir = makeTempDir();
  try {
    initGitRepo(dir);
    const result = runDsf("boot-check", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stdout.trim());
    assert.equal(parsed.kind, "refused");
    assert.equal(parsed.refusalCode, "missing-scaffold");
    assert.match(result.stderr, /missing-scaffold/);
  } finally {
    cleanup();
  }
});

test("boot-check: refused self-hosting when orchestrator is a symlink to the source repo", () => {
  const dir = makeTempDir();
  try {
    initGitRepoWithFiles(dir, {
      "AGENTS.md": "## Agent skills\n\nstub\n",
      "agents/dsf-orchestrator.md": "# stub orchestrator source\n",
    });
    mkdirSync(join(dir, ".opencode", "agents"), { recursive: true });
    symlinkSync(
      join("..", "..", "agents", "dsf-orchestrator.md"),
      join(dir, ".opencode", "agents", "dsf-orchestrator.md"),
    );
    const result = runDsf("boot-check", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stdout.trim());
    assert.equal(parsed.refusalCode, "self-hosting");
  } finally {
    cleanup();
  }
});
