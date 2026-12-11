import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const CLI_PATH = join(PROJECT_ROOT, "bin", "l3sf.ts");
const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-boot-check-verb-"));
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

function runL3sf(...args: string[]): CliResult {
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

test("boot-check: ready in a project with a tracker doc (exit 0, kind: ready)", () => {
  // Under the harness flow, only the tracker doc is load-bearing. The
  // scaffold (`AGENTS.md`) is documentation; the vendored
  // `setup-matt-pocock-skills` skill writes it on the adopter's coding CLI,
  // so the absence of `AGENTS.md` no longer refuses boot.
  const dir = makeTempDir();
  try {
    initGitRepoWithFiles(dir, {
      "docs/agents/issue-tracker.md": "# Issue tracker: Local Markdown\n\nstub\n",
    });
    const result = runL3sf("boot-check", `--cwd=${dir}`);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const parsed = JSON.parse(result.stdout.trim());
    assert.equal(parsed.kind, "ready");
  } finally {
    cleanup();
  }
});

test("boot-check: refused tracker_unconfigured when docs/agents/issue-tracker.md is missing", () => {
  // The harness flow's only boot-check refusal code: missing tracker doc.
  const dir = makeTempDir();
  try {
    initGitRepo(dir);
    const result = runL3sf("boot-check", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    // Refusal JSON now goes to stderr (consistent with all other verbs).
    const parsed = JSON.parse(result.stderr.trim());
    assert.equal(parsed.kind, "refused");
    assert.equal(parsed.refusalCode, "tracker_unconfigured");
  } finally {
    cleanup();
  }
});

test("boot-check: succeeds (dogfooding) when --repo points at the L3SF source repo", () => {
  // The harness source repo carries `docs/agents/issue-tracker.md`. The
  // previous `self-hosting` refusal code is gone; `--repo=<L3SF_HOME>` is
  // legal (dogfooding). The verb-level `--repo=<path>` plumbing is the
  // router's responsibility (T08); this test pins the boot-check outcome.
  const result = runL3sf("boot-check", `--repo=${PROJECT_ROOT}`);
  assert.equal(result.status, 0, `stderr: ${result.stderr}`);
  const parsed = JSON.parse(result.stdout.trim());
  assert.equal(parsed.kind, "ready");
});

test("boot-check: refused tracker_unconfigured when --repo points at a bare tmp (no scaffold)", () => {
  // A bare (non-scaffolded) target refuses with `tracker_unconfigured`.
  // The previous `missing-scaffold` code is retired; only the tracker
  // doc's absence refuses under the harness flow.
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const result = runL3sf("boot-check", `--repo=${dir}`);
    assert.equal(result.status, 1);
    // Refusal JSON now goes to stderr (consistent with all other verbs).
    const parsed = JSON.parse(result.stderr.trim());
    assert.equal(parsed.refusalCode, "tracker_unconfigured");
  } finally {
    cleanup();
  }
});
