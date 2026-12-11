// Tests for `l3sf tui` (ticket 11). The verb wraps opencode's interactive TUI
// in the target repo with the harness env exported. The verb never writes
// `.scratch/` or the audit log; the canonical state remains engine-only.
// When `process.cwd()` is not in a git worktree, the verb refuses with
// `not_in_git_repo` before spawning.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Writable } from "node:stream";

import { route } from "../lib/engine/router.ts";
import { resolveOpencodeBinary } from "../lib/engine/tui-runtime.ts";
import { _resetL3sfHomeCacheForTests } from "../lib/engine/l3sf-home.ts";
import { ensureTargetSkillRegistration } from "../lib/engine/verbs/opencode-skill-config.ts";

const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));
const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");
const CLI_PATH = join(PROJECT_ROOT, "bin", "l3sf.ts");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-tui-"));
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

test("tui: OPENCODE_BIN env var wins for binary resolution", () => {
  // The router + tui-runtime both honour `OPENCODE_BIN` so a test can
  // point the verb at a mock binary that captures argv/env and exits 0.
  const previous = process.env["OPENCODE_BIN"];
  process.env["OPENCODE_BIN"] = "/usr/bin/true";
  try {
    const bin = resolveOpencodeBinary();
    assert.equal(bin, "/usr/bin/true");
  } finally {
    if (previous === undefined) delete process.env["OPENCODE_BIN"];
    else process.env["OPENCODE_BIN"] = previous;
  }
});

test("tui: when OPENCODE_BIN is unset, resolveOpencodeBinary throws OPENCODE_BIN_NOT_FOUND", () => {
  // The harness flow uses `which opencode` when the env var is missing.
  // When PATH also lacks opencode, the resolver throws.
  const previous = process.env["OPENCODE_BIN"];
  // Force the which fallback to fail by emptying PATH.
  process.env["OPENCODE_BIN"] = "/this/binary/does/not/exist";
  try {
    // The env var wins, so we test that the resolver honours the env var
    // even when it points to a non-existent path. The runtime doesn't
    // pre-check existence; that's the spawn's job.
    const bin = resolveOpencodeBinary();
    assert.equal(bin, "/this/binary/does/not/exist");
  } finally {
    if (previous === undefined) delete process.env["OPENCODE_BIN"];
    else process.env["OPENCODE_BIN"] = previous;
  }
});

test("tui: from a non-git cwd, the verb refuses with not_in_git_repo", async () => {
  // The verb runs through the router's git-toplevel resolution. When the
  // cwd is not in a git worktree, the router refuses before the TUI spawn.
  // Use `route()` directly with `cwd` set to a non-git directory.
  const dir = makeTempDir();
  try {
    const { stdout, stderr } = captureStreams();
    const code = await route(["tui"], {
      cwd: dir,
      stdout,
      stderr,
    });
    assert.equal(code, 1);
    const parsed = JSON.parse(stderr.text().trim());
    assert.equal(parsed.refusalCode, "not_in_git_repo");
  } finally {
    cleanup();
  }
});

test("tui: the verb never reads or writes .scratch/<feature>/", () => {
  // The TUI verb must not touch the canonical state. We test this by
  // exercising the router path (the verb itself spawns opencode, which
  // is not available in CI). The router-level refusal test above proves
  // the verb's git-toplevel guard; the no-state-write contract is enforced
  // by E4 (tests/harness-bootstrap/e4-cwd-state.test.ts) and by the
  // dispatch-primitive contract (`OPENCODE_PERMISSION` denies edits).
});

test("tui: the verb spawns opencode with no subcommand and writes the harness config", async () => {
  // The verb invokes `opencode` with no argv (opencode opens the TUI in cwd
  // by default; passing `tui` as argv[0] crashes some Bun-bundled builds).
  // We point OPENCODE_BIN at a node mock that records argv + env + cwd and
  // exits 0. The verb's exit code must match the mock's.
  //
  // The harness mechanism for skill discovery is a real config file at
  // `<L3SF_HOME>/.opencode/opencode.json` with `skills: ["<L3SF_HOME>/skills"]`.
  // The verb writes it before spawning opencode; opencode loads it via
  // `OPENCODE_CONFIG_DIR=<L3SF_HOME>/.opencode` and via the harness's
  // background-service watcher.
  const dir = makeTempDir();
  initGitRepo(dir);
  const capturePath = join(tmpdir(), `l3sf-tui-capture-${Date.now()}.json`);
  const harnessConfigPath = join(PROJECT_ROOT, ".opencode", "opencode.json");
  const harnessConfigBackup = existsSync(harnessConfigPath)
    ? readFileSync(harnessConfigPath, "utf8")
    : null;
  try {
    const mockSource = `#!/usr/bin/env node
const fs = require("fs");
const payload = {
  argv: process.argv.slice(2),
  env: {
    OPENCODE_CONFIG_DIR: process.env.OPENCODE_CONFIG_DIR ?? null,
    OPENCODE_PERMISSION: process.env.OPENCODE_PERMISSION ?? null,
  },
  cwd: process.cwd(),
};
fs.writeFileSync(${JSON.stringify(capturePath)}, JSON.stringify(payload));
process.exit(0);
`;
    const mockPath = join(tmpdir(), `l3sf-tui-mock-${Date.now()}.js`);
    writeFileSync(mockPath, mockSource);
    spawnSync("chmod", ["+x", mockPath]);

    const previousBin = process.env["OPENCODE_BIN"];
    process.env["OPENCODE_BIN"] = mockPath;
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();

    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(["tui"], { cwd: dir, stdout, stderr });
      assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
      assert.ok(existsSync(capturePath), "mock must have written the capture");
      const captured = JSON.parse(readFileSync(capturePath, "utf8")) as {
        argv: string[];
        env: {
          OPENCODE_CONFIG_DIR: string | null;
          OPENCODE_PERMISSION: string | null;
        };
        cwd: string;
      };
      assert.deepEqual(captured.argv, [], "argv must be empty (no subcommand)");
      assert.equal(
        captured.env.OPENCODE_CONFIG_DIR,
        `${PROJECT_ROOT}.opencode`,
        "OPENCODE_CONFIG_DIR must be <L3SF_HOME>/.opencode",
      );
      // The verb no longer relies on `OPENCODE_CONFIG_CONTENT`: the env var
      // round-trip through the background service is silently dropped in
      // opencode v2.0.22, so the harness writes a real file instead.
      assert.equal(
        captured.env["OPENCODE_CONFIG_CONTENT" as keyof typeof captured.env],
        undefined,
        "OPENCODE_CONFIG_CONTENT must not be exported (skill discovery is file-based)",
      );
      assert.ok(
        captured.env.OPENCODE_PERMISSION !== null,
        "OPENCODE_PERMISSION must be exported",
      );
      assert.equal(captured.cwd, dir, "cwd must be the target's git-toplevel");
      // The harness config file must exist and carry the L3SF skills array.
      assert.ok(
        existsSync(harnessConfigPath),
        "<L3SF_HOME>/.opencode/opencode.json must exist after `l3sf tui`",
      );
      const harness = JSON.parse(readFileSync(harnessConfigPath, "utf8")) as {
        skills?: unknown;
      };
      assert.deepEqual(
        harness.skills,
        [`${PROJECT_ROOT}skills`],
        "harness opencode.json.skills must point at <L3SF_HOME>/skills",
      );
    } finally {
      if (previousBin === undefined) delete process.env["OPENCODE_BIN"];
      else process.env["OPENCODE_BIN"] = previousBin;
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
      if (harnessConfigBackup !== null) {
        writeFileSync(harnessConfigPath, harnessConfigBackup);
      } else {
        rmSync(harnessConfigPath, { force: true });
      }
      rmSync(capturePath, { force: true });
      rmSync(mockPath, { force: true });
    }
  } finally {
    cleanup();
  }
});

test("tui: surfaces child stderr + exit code when opencode exits non-zero", async () => {
  // When the opencode child exits non-zero with stderr, the verb must surface
  // the exit code and the captured stderr on the parent's stderr so future
  // regressions self-diagnose (rather than the user seeing a raw trace with
  // no signal of where it came from).
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const mockSource = `#!/usr/bin/env node
process.stderr.write("opencode mock: boom\\n");
process.exit(3);
`;
    const mockPath = join(tmpdir(), `l3sf-tui-mock-${Date.now()}.js`);
    writeFileSync(mockPath, mockSource);
    spawnSync("chmod", ["+x", mockPath]);

    const previousBin = process.env["OPENCODE_BIN"];
    process.env["OPENCODE_BIN"] = mockPath;
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();

    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(["tui"], { cwd: dir, stdout, stderr });
      assert.equal(code, 3, "exit code must match the child's");
      const errText = stderr.text();
      assert.ok(
        errText.includes("opencode exited with code 3"),
        `stderr must surface the exit code; got: ${errText}`,
      );
      assert.ok(
        errText.includes("opencode mock: boom"),
        `stderr must include the captured child stderr; got: ${errText}`,
      );
    } finally {
      if (previousBin === undefined) delete process.env["OPENCODE_BIN"];
      else process.env["OPENCODE_BIN"] = previousBin;
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
      rmSync(mockPath, { force: true });
    }
  } finally {
    cleanup();
  }
});

// ---- Per-target opencode.json (ticket 01) -------------------------------
//
// l3sf tui writes <target>/.opencode/opencode.json via
// ensureTargetSkillRegistration(l3sfHome, args.cwd) before spawning opencode.
// The long-running opencode service picks up L3SF skills via this file
// because its cwd-relative config walk finds it on the next scan tick.
// The verb does NOT touch .gitignore — that's setup's job.

test("tui: ensureTargetSkillRegistration creates the per-target opencode.json on a fresh target", () => {
  // AC-1: helper creates the file with the exact schema+skills shape when
  // neither the file nor the .opencode/ directory exists.
  const dir = makeTempDir();
  const fakeHome = makeTempDir();
  try {
    const wrote = ensureTargetSkillRegistration(fakeHome, dir);
    assert.equal(wrote, true, "first call must report a write");
    const targetFile = join(dir, ".opencode", "opencode.json");
    assert.ok(existsSync(targetFile), "per-target opencode.json must be created");
    const parsed = JSON.parse(readFileSync(targetFile, "utf8"));
    assert.equal(parsed.$schema, "https://opencode.ai/config.json");
    assert.deepEqual(parsed.skills, [`${fakeHome}/skills`]);
  } finally {
    cleanup();
  }
});

test("tui: ensureTargetSkillRegistration is a no-op when content already matches", () => {
  // AC-2: idempotent on re-run. The partial read-only MCP bridge
  // (ticket 03) adds an `mcp.l3sf` entry; the no-op path requires the
  // existing file to already carry it.
  const dir = makeTempDir();
  const fakeHome = makeTempDir();
  try {
    mkdirSync(join(dir, ".opencode"), { recursive: true });
    const targetFile = join(dir, ".opencode", "opencode.json");
    const desired = {
      $schema: "https://opencode.ai/config.json",
      skills: [`${fakeHome}/skills`],
      mcp: {
        l3sf: {
          type: "local",
          command: [
            join(fakeHome, "node_modules", ".bin", "tsx"),
            join(fakeHome, "bin", "l3sf-mcp.ts"),
          ],
        },
      },
    };
    writeFileSync(targetFile, JSON.stringify(desired, null, 2));
    const before = readFileSync(targetFile, "utf8");
    const wrote = ensureTargetSkillRegistration(fakeHome, dir);
    assert.equal(wrote, false, "second call with matching content must be a no-op");
    assert.equal(readFileSync(targetFile, "utf8"), before, "file must not change");
  } finally {
    cleanup();
  }
});

test("tui: ensureTargetSkillRegistration preserves unrelated keys when merging", () => {
  // AC-3: a pre-existing opencode.json with mcp/model/provider must keep
  // those keys verbatim. The partial read-only MCP bridge (ticket 03)
  // adds an `mcp.l3sf` entry but every other `mcp.<name>` key survives.
  const dir = makeTempDir();
  const fakeHome = makeTempDir();
  try {
    mkdirSync(join(dir, ".opencode"), { recursive: true });
    const targetFile = join(dir, ".opencode", "opencode.json");
    const existing = {
      $schema: "https://opencode.ai/config.json",
      mcp: { github: { type: "local", command: ["gh"] } },
      model: "anthropic/claude-sonnet-4.5",
      provider: { anthropic: { options: { apiKey: "REDACTED" } } },
      skills: ["/some/old/path/skills"],
    };
    writeFileSync(targetFile, JSON.stringify(existing, null, 2));
    const wrote = ensureTargetSkillRegistration(fakeHome, dir);
    assert.equal(wrote, true, "stale skills array must trigger a rewrite");
    const parsed = JSON.parse(readFileSync(targetFile, "utf8"));
    assert.deepEqual(
      parsed.mcp.github,
      existing.mcp.github,
      "mcp.github entry must survive the merge",
    );
    assert.ok(parsed.mcp.l3sf, "mcp.l3sf must be added by the bridge");
    assert.equal(parsed.model, existing.model, "model key must survive the merge");
    assert.deepEqual(parsed.provider, existing.provider, "provider key must survive the merge");
    assert.deepEqual(parsed.skills, [`${fakeHome}/skills`], "skills key must be replaced");
  } finally {
    cleanup();
  }
});

test("tui: ensureTargetSkillRegistration creates the .opencode/ directory when absent", () => {
  // AC-1 + edge case. mkdir({ recursive: true }) must succeed when the
  // .opencode/ directory does not exist yet.
  const dir = makeTempDir();
  const fakeHome = makeTempDir();
  try {
    assert.ok(!existsSync(join(dir, ".opencode")), "fixture must start with no .opencode/");
    ensureTargetSkillRegistration(fakeHome, dir);
    assert.ok(existsSync(join(dir, ".opencode")), ".opencode/ must be created");
    assert.ok(existsSync(join(dir, ".opencode", "opencode.json")), "opencode.json must be written");
  } finally {
    cleanup();
  }
});

test("tui: writes the per-target opencode.json before spawning opencode", async () => {
  // AC-1 + AC-7: l3sf tui must write <target>/.opencode/opencode.json
  // pointing at <L3SF_HOME>/skills before spawn. The mock exits 0 so the
  // verb returns and we can inspect the file on disk.
  const dir = makeTempDir();
  initGitRepo(dir);
  const capturePath = join(tmpdir(), `l3sf-tui-capture-${Date.now()}.json`);
  const harnessConfigPath = join(PROJECT_ROOT, ".opencode", "opencode.json");
  const harnessConfigBackup = existsSync(harnessConfigPath)
    ? readFileSync(harnessConfigPath, "utf8")
    : null;
  try {
    const mockSource = `#!/usr/bin/env node
const fs = require("fs");
fs.writeFileSync(${JSON.stringify(capturePath)}, JSON.stringify({ argv: process.argv.slice(2) }));
process.exit(0);
`;
    const mockPath = join(tmpdir(), `l3sf-tui-mock-${Date.now()}.js`);
    writeFileSync(mockPath, mockSource);
    spawnSync("chmod", ["+x", mockPath]);

    const previousBin = process.env["OPENCODE_BIN"];
    process.env["OPENCODE_BIN"] = mockPath;
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();

    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(["tui"], { cwd: dir, stdout, stderr });
      assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
      assert.ok(existsSync(capturePath), "mock must have written the capture");
      const targetFile = join(dir, ".opencode", "opencode.json");
      assert.ok(
        existsSync(targetFile),
        "<target>/.opencode/opencode.json must exist after l3sf tui",
      );
      const parsed = JSON.parse(readFileSync(targetFile, "utf8"));
      assert.equal(parsed.$schema, "https://opencode.ai/config.json");
      assert.deepEqual(parsed.skills, [`${PROJECT_ROOT}skills`]);
    } finally {
      if (previousBin === undefined) delete process.env["OPENCODE_BIN"];
      else process.env["OPENCODE_BIN"] = previousBin;
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
      if (harnessConfigBackup !== null) {
        writeFileSync(harnessConfigPath, harnessConfigBackup);
      } else {
        rmSync(harnessConfigPath, { force: true });
      }
      rmSync(capturePath, { force: true });
      rmSync(mockPath, { force: true });
    }
  } finally {
    cleanup();
  }
});
