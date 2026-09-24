// Tests for `dsf scaffold --repo=<path>` (ticket 10). The verb writes the
// per-target matt-pocock compatibility surface:
//   - `AGENTS.md` (or `CLAUDE.md` if it already exists) with the
//     `## Agent skills` block per the DSF fork of `setup-matt-pocock-skills`.
//   - `docs/agents/issue-tracker.md`
//   - `docs/agents/triage-labels.md`
//   - `docs/agents/domain.md`
// Idempotently (re-running against an already-scaffolded target prints
// `skipped: <path>` for each existing file). Refuses with
// `SHADOWED_BY_PROJECT_OPENCODE` if the target carries planted
// `.opencode/agents/dsf-*.md` or matching DSF-runtime skill folders.
// Does NOT copy DSF's `bin/`, `lib/`, `.opencode/`, or `package.json`.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Writable } from "node:stream";

import { route } from "../lib/engine/router.ts";

const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));
const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");
const CLI_PATH = join(PROJECT_ROOT, "bin", "dsf.ts");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsf-scaffold-"));
  tempDirs.push(dir);
  return dir;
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

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

class CaptureStream extends Writable {
  chunks: string[] = [];
  override _write(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.chunks.push(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
    callback();
  }
  text(): string {
    return this.chunks.join("");
  }
}

function captureStreams(): { stdout: CaptureStream; stderr: CaptureStream } {
  return { stdout: new CaptureStream(), stderr: new CaptureStream() };
}

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runDsfCli(cwd: string, ...args: string[]): CliResult {
  const result = spawnSync(TSX_BIN, [CLI_PATH, ...args], {
    encoding: "utf8",
    cwd: PROJECT_ROOT,
    env: { ...process.env },
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

test("scaffold: writes AGENTS.md and the three docs files on a fresh target", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const { stdout, stderr } = captureStreams();
    const code = await route(["scaffold", `--repo=${dir}`], { stdout, stderr });
    assert.equal(code, 0, `stderr: ${stderr.text()}`);
    const out = stdout.text();
    assert.match(out, /AGENTS\.md/);
    assert.match(out, /docs\/agents\/issue-tracker\.md/);
    assert.match(out, /docs\/agents\/triage-labels\.md/);
    assert.match(out, /docs\/agents\/domain\.md/);
    assert.ok(existsSync(join(dir, "AGENTS.md")));
    assert.ok(existsSync(join(dir, "docs/agents/issue-tracker.md")));
    assert.ok(existsSync(join(dir, "docs/agents/triage-labels.md")));
    assert.ok(existsSync(join(dir, "docs/agents/domain.md")));
  } finally {
    cleanup();
  }
});

test("scaffold: AGENTS.md contains the '## Agent skills' block", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const { stdout, stderr } = captureStreams();
    await route(["scaffold", `--repo=${dir}`], { stdout, stderr });
    const content = readFileSync(join(dir, "AGENTS.md"), "utf8");
    assert.match(content, /^##\s+Agent\s+skills/m);
    assert.match(content, /Issue tracker/);
    assert.match(content, /Triage labels/);
    assert.match(content, /Domain docs/);
  } finally {
    cleanup();
  }
});

test("scaffold: edits CLAUDE.md (and never creates AGENTS.md) when CLAUDE.md already exists", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    writeFileSync(
      join(dir, "CLAUDE.md"),
      "# Project README\n\nSome pre-existing content.\n",
      "utf8",
    );
    const { stdout, stderr } = captureStreams();
    const code = await route(["scaffold", `--repo=${dir}`], { stdout, stderr });
    assert.equal(code, 0, `stderr: ${stderr.text()}`);
    assert.ok(!existsSync(join(dir, "AGENTS.md")), "AGENTS.md must not be created when CLAUDE.md exists");
    assert.ok(existsSync(join(dir, "CLAUDE.md")));
    const claude = readFileSync(join(dir, "CLAUDE.md"), "utf8");
    assert.match(claude, /##\s+Agent\s+skills/m);
    // Pre-existing content is preserved.
    assert.match(claude, /# Project README/);
    assert.match(claude, /Some pre-existing content/);
  } finally {
    cleanup();
  }
});

test("scaffold: idempotent re-run skips existing files and prints skipped: lines", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const { stdout: stdout1, stderr: stderr1 } = captureStreams();
    await route(["scaffold", `--repo=${dir}`], { stdout: stdout1, stderr: stderr1 });
    const { stdout, stderr } = captureStreams();
    const code = await route(["scaffold", `--repo=${dir}`], { stdout, stderr });
    assert.equal(code, 0, `stderr: ${stderr.text()}`);
    const out = stdout.text();
    assert.match(out, /skipped:/);
  } finally {
    cleanup();
  }
});

test("scaffold: refuses SHADOWED_BY_PROJECT_OPENCODE when target carries .opencode/agents/dsf-triage.md", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    mkdirSync(join(dir, ".opencode", "agents"), { recursive: true });
    writeFileSync(
      join(dir, ".opencode/agents/dsf-triage.md"),
      "# planted shadow\n",
      "utf8",
    );
    const { stdout, stderr } = captureStreams();
    const code = await route(["scaffold", `--repo=${dir}`], { stdout, stderr });
    assert.equal(code, 1);
    const parsed = JSON.parse(stderr.text().trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "SHADOWED_BY_PROJECT_OPENCODE");
    assert.match(parsed.message, /dsf-triage\.md/);
  } finally {
    cleanup();
  }
});

test("scaffold: refuses SHADOWED_BY_PROJECT_OPENCODE when target carries skills/triage/SKILL.md", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    mkdirSync(join(dir, "skills", "triage"), { recursive: true });
    writeFileSync(join(dir, "skills/triage/SKILL.md"), "# planted shadow\n", "utf8");
    const { stdout, stderr } = captureStreams();
    const code = await route(["scaffold", `--repo=${dir}`], { stdout, stderr });
    assert.equal(code, 1);
    const parsed = JSON.parse(stderr.text().trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "SHADOWED_BY_PROJECT_OPENCODE");
    assert.match(parsed.message ?? "", /skills\/triage\/SKILL\.md/);
  } finally {
    cleanup();
  }
});

test("scaffold: does NOT copy .opencode/agents/ or .opencode/skills/ into the target", async () => {
  // The harness ships agents + skills; `dsf scaffold` only writes docs.
  // A regression that copies `bin/`, `lib/`, `.opencode/agents/`, or
  // `.opencode/skills/` would break the "no DSF implementation files in
  // the target repo" promise.
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const { stdout, stderr } = captureStreams();
    await route(["scaffold", `--repo=${dir}`], { stdout, stderr });
    assert.ok(!existsSync(join(dir, "bin")), "bin/ must not be copied");
    assert.ok(!existsSync(join(dir, "lib")), "lib/ must not be copied");
    assert.ok(!existsSync(join(dir, ".opencode/agents")), ".opencode/agents/ must not be copied");
    assert.ok(!existsSync(join(dir, ".opencode/skills")), ".opencode/skills/ must not be copied");
    // `package.json` is not touched either.
    assert.ok(!existsSync(join(dir, "package.json")));
  } finally {
    cleanup();
  }
});

test("scaffold: CLI exit 0 on a fresh target", () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const result = runDsfCli(dir, "scaffold", `--repo=${dir}`);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
  } finally {
    cleanup();
  }
});
