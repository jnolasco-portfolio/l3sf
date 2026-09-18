import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));
const CLI_PATH = join(PROJECT_ROOT, "lib", "boot-check-cli.ts");
const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsf-boot-cli-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

interface CliRunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runCli(cwd: string): CliRunResult {
  const result = spawnSync(TSX_BIN, [CLI_PATH, cwd], {
    encoding: "utf8",
    cwd: PROJECT_ROOT,
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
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
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@t",
      },
    },
  );
}

function initGitRepoWithFiles(dir: string, files: Record<string, string>): void {
  spawnSync("git", ["init", "-q"], { cwd: dir });
  for (const [relPath, content] of Object.entries(files)) {
    const absPath = join(dir, relPath);
    mkdirSync(join(absPath, ".."), { recursive: true });
    writeFileSync(absPath, content, "utf8");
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
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@t",
      },
    },
  );
}

function parseStdoutJson(stdout: string): unknown {
  return JSON.parse(stdout.trim());
}

test("CLI: in a fresh git repo with no AGENTS.md → refused missing-scaffold", () => {
  const repo = makeTempDir();
  try {
    initGitRepo(repo);
    const result = runCli(repo);
    assert.equal(result.status, 1);
    const parsed = parseStdoutJson(result.stdout) as { kind: string; refusalCode: string };
    assert.equal(parsed.kind, "refused");
    assert.equal(parsed.refusalCode, "missing-scaffold");
    assert.match(result.stderr, /missing-scaffold/);
  } finally {
    cleanup();
  }
});

test("CLI: in a git repo with AGENTS.md lacking the scaffold block → refused missing-scaffold", () => {
  const repo = makeTempDir();
  try {
    initGitRepoWithFiles(repo, {
      "AGENTS.md": "# Project\n\n## Some other section\n",
    });
    const result = runCli(repo);
    assert.equal(result.status, 1);
    const parsed = parseStdoutJson(result.stdout) as { kind: string; refusalCode: string };
    assert.equal(parsed.kind, "refused");
    assert.equal(parsed.refusalCode, "missing-scaffold");
  } finally {
    cleanup();
  }
});

test("CLI: in a git repo with AGENTS.md containing the scaffold block → ready (exit 0)", () => {
  const repo = makeTempDir();
  try {
    initGitRepoWithFiles(repo, {
      "AGENTS.md": "## Agent skills\n\nstub\n",
      ".opencode/agents/dsf-orchestrator.md": "# stub\n",
      "docs/agents/issue-tracker.md": "# Issue tracker: Local Markdown\n\nstub\n",
    });
    const result = runCli(repo);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const parsed = parseStdoutJson(result.stdout) as { kind: string };
    assert.equal(parsed.kind, "ready");
  } finally {
    cleanup();
  }
});

test("CLI: in a git repo with scaffold but no docs/agents/issue-tracker.md → refused tracker_unconfigured", () => {
  const repo = makeTempDir();
  try {
    initGitRepoWithFiles(repo, {
      "AGENTS.md": "## Agent skills\n\nstub\n",
      ".opencode/agents/dsf-orchestrator.md": "# stub\n",
    });
    const result = runCli(repo);
    assert.equal(result.status, 1, `stderr: ${result.stderr}`);
    const parsed = parseStdoutJson(result.stdout) as {
      kind: string;
      refusalCode: string;
    };
    assert.equal(parsed.kind, "refused");
    assert.equal(parsed.refusalCode, "tracker_unconfigured");
    assert.match(result.stderr, /tracker_unconfigured/);
  } finally {
    cleanup();
  }
});

test("CLI: in a git repo with scaffold and a tracker file that has no '# Issue tracker:' title → refused tracker_unconfigured", () => {
  const repo = makeTempDir();
  try {
    initGitRepoWithFiles(repo, {
      "AGENTS.md": "## Agent skills\n\nstub\n",
      ".opencode/agents/dsf-orchestrator.md": "# stub\n",
      "docs/agents/issue-tracker.md":
        "# Some other heading\n\nNo tracker here.\n",
    });
    const result = runCli(repo);
    assert.equal(result.status, 1, `stderr: ${result.stderr}`);
    const parsed = parseStdoutJson(result.stdout) as {
      kind: string;
      refusalCode: string;
    };
    assert.equal(parsed.kind, "refused");
    assert.equal(parsed.refusalCode, "tracker_unconfigured");
  } finally {
    cleanup();
  }
});

test("CLI: outside any git repo → refused missing-scaffold with the no-git-repository message", () => {
  const dir = makeTempDir();
  try {
    const result = runCli(dir);
    assert.equal(result.status, 1);
    const parsed = parseStdoutJson(result.stdout) as { kind: string; refusalCode: string; message: string };
    assert.equal(parsed.kind, "refused");
    assert.equal(parsed.refusalCode, "missing-scaffold");
    assert.match(parsed.message, /not inside a git repository/i);
  } finally {
    cleanup();
  }
});

test("CLI: in a git repo with scaffold + symlinked orchestrator file → refused self-hosting", () => {
  const repo = makeTempDir();
  try {
    initGitRepoWithFiles(repo, {
      "AGENTS.md": "## Agent skills\n\nstub\n",
      "agents/dsf-orchestrator.md": "# stub orchestrator source\n",
    });
    mkdirSync(join(repo, ".opencode", "agents"), { recursive: true });
    symlinkSync(
      join("..", "..", "agents", "dsf-orchestrator.md"),
      join(repo, ".opencode", "agents", "dsf-orchestrator.md"),
    );
    const result = runCli(repo);
    assert.equal(result.status, 1);
    const parsed = parseStdoutJson(result.stdout) as { kind: string; refusalCode: string; message: string };
    assert.equal(parsed.kind, "refused");
    assert.equal(parsed.refusalCode, "self-hosting");
    assert.match(parsed.message, /DSF source repo/i);
    assert.match(parsed.message, /matt/i);
  } finally {
    cleanup();
  }
});