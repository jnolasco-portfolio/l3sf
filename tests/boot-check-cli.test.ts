import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));
const CLI_PATH = join(PROJECT_ROOT, "lib", "boot-check-cli.ts");
const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-boot-cli-"));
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

test("CLI: in a fresh git repo with no docs/agents/issue-tracker.md → refused tracker_unconfigured", () => {
  // Under the harness flow (ADR-0009, ticket 09), only `tracker_unconfigured`
  // is a load-bearing boot-check refusal. The previous `missing-scaffold`
  // refusal code is gone: the vendored `setup-matt-pocock-skills` skill
  // writes the docs surface on the adopter's coding CLI, so the absence of
  // `AGENTS.md` is no longer engine-blocking.
  const repo = makeTempDir();
  try {
    initGitRepo(repo);
    const result = runCli(repo);
    assert.equal(result.status, 1);
    const parsed = parseStdoutJson(result.stdout) as { kind: string; refusalCode: string };
    assert.equal(parsed.kind, "refused");
    assert.equal(parsed.refusalCode, "tracker_unconfigured");
  } finally {
    cleanup();
  }
});

test("CLI: in a git repo with docs/agents/issue-tracker.md declaring Local Markdown → ready (exit 0)", () => {
  // The boot-check now succeeds when the tracker file declares a valid
  // `# Issue tracker:` title. The presence of `AGENTS.md` (or any other
  // docs-surface file) is no longer load-bearing; the vendored skill
  // writes them.
  const repo = makeTempDir();
  try {
    initGitRepoWithFiles(repo, {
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

test("CLI: in a git repo with docs surface but no docs/agents/issue-tracker.md → refused tracker_unconfigured", () => {
  // Even when the target carries an `AGENTS.md` (written by the vendored
  // setup-matt-pocock-skills skill), the boot-check now refuses on the
  // tracker doc alone — the rest of the docs surface is documentation
  // under the harness flow, the tracker is engine input.
  const repo = makeTempDir();
  try {
    initGitRepoWithFiles(repo, {
      "AGENTS.md": "## Agent skills\n\nstub\n",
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

test("CLI: in a git repo with a tracker file that has no '# Issue tracker:' title → refused tracker_unconfigured", () => {
  const repo = makeTempDir();
  try {
    initGitRepoWithFiles(repo, {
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

test("CLI: outside any git repo → refused with the no-git-repository message", () => {
  // The no-git path now refuses with `tracker_unconfigured` (the only
  // remaining refusal code) and the existing no-git-repository message.
  // The previous `missing-scaffold` code is retired; the engine no longer
  // distinguishes "no docs surface" from "no git repo" at the CLI seam.
  const dir = makeTempDir();
  try {
    const result = runCli(dir);
    assert.equal(result.status, 1);
    const parsed = parseStdoutJson(result.stdout) as { kind: string; refusalCode: string; message: string };
    assert.equal(parsed.kind, "refused");
    assert.equal(parsed.refusalCode, "tracker_unconfigured");
    assert.match(parsed.message, /not inside a git repository/i);
  } finally {
    cleanup();
  }
});

test("CLI: in the harness source repo (--repo=<L3SF_HOME>) → ready (dogfooding)", () => {
  // The L3SF source repo carries `docs/agents/issue-tracker.md` and lives in
  // a git worktree. The previous `self-hosting` refusal code is gone; the
  // harness is allowed to dogfood against its own source repo.
  const result = runCli(PROJECT_ROOT);
  assert.equal(result.status, 0, `stderr: ${result.stderr}`);
  const parsed = parseStdoutJson(result.stdout) as { kind: string };
  assert.equal(parsed.kind, "ready");
});
