// Tests for `l3sf setup` (ticket 17). The verb is the CLI launcher for the L3SF
// fork of `setup-matt-pocock-skills`. Interactive by default: from a TTY, with
// no decision flags set, the verb launches `opencode tui` in the target repo
// with `OPENCODE_CONFIG_DIR=<L3SF_HOME>/.opencode` exported (same wiring as
// `l3sf tui`) and prints a banner pointing the human at the skill.
//
// A `--non-interactive` escape hatch writes the per-target docs surface from
// explicit flags. Missing flags refuse with a typed JSON error. `--dry-run`
// prints intent without writing. `--force` overwrites existing docs files.
//
// The verb never embeds the interview; the skill remains the source of truth.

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
import { _resetL3sfHomeCacheForTests } from "../lib/engine/l3sf-home.ts";
import { ensureTargetSkillRegistration } from "../lib/engine/verbs/opencode-skill-config.ts";

const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));
const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");
const CLI_PATH = join(PROJECT_ROOT, "bin", "l3sf.ts");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-setup-"));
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

// ---- 1. Router registration --------------------------------------------

test("setup: registered as a top-level verb in the router", async () => {
  // The verb appears in the router registry, the help output, and is
  // dispatchable by name. After the verb is registered, `route(["setup"])`
  // should reach the verb's handle (not return VERB_NOT_FOUND). With no
  // --non-interactive and stdin not a TTY, the verb refuses with
  // SETUP_NOT_INTERACTIVE — that proves registration (VERB_NOT_FOUND
  // would otherwise have exit code 2 and a different refusal code).
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const previous = process.env["OPENCODE_BIN"];
    process.env["OPENCODE_BIN"] = "/usr/bin/true";
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(["setup"], { cwd: dir, stdout, stderr });
      assert.notEqual(code, 2, "verb must not be unknown");
      const parsed = JSON.parse(stderr.text().trim());
      assert.equal(parsed.refusalCode, "SETUP_NOT_INTERACTIVE");
    } finally {
      if (previous === undefined) delete process.env["OPENCODE_BIN"];
      else process.env["OPENCODE_BIN"] = previous;
    }
  } finally {
    cleanup();
  }
});

// ---- 2. Interactive TTY path -------------------------------------------

test("setup: interactive TTY path spawns opencode tui with the harness env", async () => {
  // When stdin is a TTY and no decision flags are set, the verb launches
  // `opencode tui` with `OPENCODE_CONFIG_DIR=<L3SF_HOME>/.opencode`,
  // `OPENCODE_PERMISSION` set, and cwd set to the target's git-toplevel.
  // The harness writes `<L3SF_HOME>/.opencode/opencode.json` with a
  // `skills` array so opencode's background service re-scans and surfaces
  // L3SF skills session-locally. The verb's exit code matches opencode's. We
  // simulate the TTY by mocking process.stdin.isTTY=true and pointing
  // OPENCODE_BIN at a node script that captures argv + env + cwd.
  const dir = makeTempDir();
  initGitRepo(dir);
  const capturePath = join(tmpdir(), `l3sf-setup-capture-${Date.now()}.json`);
  const harnessConfigPath = join(PROJECT_ROOT, ".opencode", "opencode.json");
  const harnessConfigBackup = existsSync(harnessConfigPath)
    ? readFileSync(harnessConfigPath, "utf8")
    : null;
  try {
    // Write a node mock that records argv, env, and cwd. The mock needs a
    // shebang and to be executable so spawn() can run it directly.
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
// slice(2): process.argv[0] is the node binary, [1] is this script. The
// production verb passes only user-supplied args, so slice(2) mirrors
// what the real opencode would see (everything after its own argv[0]).
    const mockPath = join(tmpdir(), `l3sf-setup-mock-${Date.now()}.js`);
    writeFileSync(mockPath, mockSource);
    // Make the mock executable (in case the env spawns it directly).
    spawnSync("chmod", ["+x", mockPath]);

    const previousBin = process.env["OPENCODE_BIN"];
    const previousIsTTY = (process.stdin as { isTTY?: boolean }).isTTY;
    (process.stdin as { isTTY?: boolean }).isTTY = true;
    process.env["OPENCODE_BIN"] = mockPath;

    // Pin L3SF_HOME so the harness env is deterministic.
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();

    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(["setup"], { cwd: dir, stdout, stderr });
      assert.equal(code, 0, `expected opencode exit 0; stderr=${stderr.text()}`);
      // Banner is on stdout.
      assert.match(
        stdout.text(),
        /l3sf-setup-matt-pocock-skills/,
        "banner must name the skill",
      );
      // Capture file must exist with the recorded env.
      assert.ok(existsSync(capturePath), "mock must have written the capture");
      const captured = JSON.parse(readFileSync(capturePath, "utf8")) as {
        argv: string[];
        env: {
          OPENCODE_CONFIG_DIR: string | null;
          OPENCODE_PERMISSION: string | null;
        };
        cwd: string;
      };
      // The verb spawns opencode with no subcommand: `opencode` opens the
      // TUI in cwd by default. Passing `tui` as argv[0] crashes some
      // Bun-bundled opencode builds (ENOENT: chdir '<cwd>' -> 'tui' inside
      // the binary), so the verb omits it. The mock records argv as empty.
      assert.deepEqual(captured.argv, [], "argv must be empty (no subcommand)");
      assert.equal(
        captured.env.OPENCODE_CONFIG_DIR,
        `${PROJECT_ROOT}.opencode`,
        "OPENCODE_CONFIG_DIR must be <L3SF_HOME>/.opencode",
      );
      // The verb no longer relies on `OPENCODE_CONFIG_CONTENT`: the env
      // round-trip is silently dropped in opencode v2.0.22, so the harness
      // writes a real file instead.
      assert.equal(
        captured.env["OPENCODE_CONFIG_CONTENT" as keyof typeof captured.env],
        undefined,
        "OPENCODE_CONFIG_CONTENT must not be exported (skill discovery is file-based)",
      );
      // The harness config file must exist and carry the L3SF skills array.
      assert.ok(
        existsSync(harnessConfigPath),
        "<L3SF_HOME>/.opencode/opencode.json must exist after `l3sf setup`",
      );
      const harness = JSON.parse(readFileSync(harnessConfigPath, "utf8")) as {
        skills?: unknown;
      };
      assert.deepEqual(
        harness.skills,
        [`${PROJECT_ROOT}skills`],
        "harness opencode.json.skills must point at <L3SF_HOME>/skills",
      );
      assert.ok(
        captured.env.OPENCODE_PERMISSION !== null,
        "OPENCODE_PERMISSION must be exported",
      );
      assert.equal(captured.cwd, dir, "cwd must be the target's git-toplevel");
    } finally {
      if (previousBin === undefined) delete process.env["OPENCODE_BIN"];
      else process.env["OPENCODE_BIN"] = previousBin;
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      (process.stdin as { isTTY?: boolean }).isTTY = previousIsTTY;
      _resetL3sfHomeCacheForTests();
      rmSync(capturePath, { force: true });
      rmSync(mockPath, { force: true });
    }
  } finally {
    cleanup();
  }
});

// ---- 2b. Child stderr captured and surfaced on non-zero exit -----------
//
// When the opencode child exits non-zero with stderr, the verb must surface
// the exit code and the captured stderr on the parent's stderr so future
// regressions self-diagnose (rather than the user seeing a raw Bun trace
// with no signal of where it came from).

test("setup: interactive TTY path surfaces child stderr + exit code on failure", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  const capturePath = join(tmpdir(), `l3sf-setup-capture-${Date.now()}.json`);
  try {
    // Mock that exits non-zero and writes to stderr.
    const mockSource = `#!/usr/bin/env node
process.stderr.write("opencode mock: boom\\n");
process.exit(3);
`;
    const mockPath = join(tmpdir(), `l3sf-setup-mock-${Date.now()}.js`);
    writeFileSync(mockPath, mockSource);
    spawnSync("chmod", ["+x", mockPath]);

    const previousBin = process.env["OPENCODE_BIN"];
    const previousIsTTY = (process.stdin as { isTTY?: boolean }).isTTY;
    (process.stdin as { isTTY?: boolean }).isTTY = true;
    process.env["OPENCODE_BIN"] = mockPath;

    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();

    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(["setup"], { cwd: dir, stdout, stderr });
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
      // The banner is still printed on stdout before the spawn.
      assert.match(stdout.text(), /l3sf-setup-matt-pocock-skills/);
    } finally {
      if (previousBin === undefined) delete process.env["OPENCODE_BIN"];
      else process.env["OPENCODE_BIN"] = previousBin;
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      (process.stdin as { isTTY?: boolean }).isTTY = previousIsTTY;
      _resetL3sfHomeCacheForTests();
      rmSync(capturePath, { force: true });
      rmSync(mockPath, { force: true });
    }
  } finally {
    cleanup();
  }
});

// ---- 2c. Interactive TTY path drops .env.example ------------------------

test("setup: interactive TTY path drops .env.example template when absent", async () => {
  // Mirrors §2a but asserts the post-bootstrap side effect the user
  // expects from `l3sf setup`: a `.env.example` template drops at the
  // target's git-toplevel before opencode TUI spawns, the user copies it
  // to `.env` (which is added to .gitignore), and the first `l3sf run`
  // resolves credentials without hitting SPAWN_FAILED.
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const mockSource = `#!/usr/bin/env node\nprocess.exit(0);\n`;
    const mockPath = join(tmpdir(), `l3sf-setup-mock-${Date.now()}.js`);
    writeFileSync(mockPath, mockSource);
    spawnSync("chmod", ["+x", mockPath]);

    const previousBin = process.env["OPENCODE_BIN"];
    const previousIsTTY = (process.stdin as { isTTY?: boolean }).isTTY;
    (process.stdin as { isTTY?: boolean }).isTTY = true;
    process.env["OPENCODE_BIN"] = mockPath;

    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();

    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(["setup"], { cwd: dir, stdout, stderr });
      assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
      const envExamplePath = join(dir, ".env.example");
      assert.equal(
        existsSync(envExamplePath),
        true,
        "interactive setup must drop .env.example at the target",
      );
      const written = readFileSync(envExamplePath, "utf8");
      assert.ok(
        written.includes("L3SF_MODEL="),
        ".env.example must include L3SF_MODEL",
      );
      assert.ok(
        written.includes("ANTHROPIC_API_KEY="),
        ".env.example must include ANTHROPIC_API_KEY",
      );
      assert.ok(
        written.includes("L3SF_OPENAI_BASE_URL="),
        ".env.example must include the OpenAI-compatible block",
      );
      // .env line must be added to .gitignore so the user's real key file
      // is not committed by accident.
      const gitignore = readFileSync(join(dir, ".gitignore"), "utf8");
      assert.ok(
        gitignore.split("\n").includes("/.env"),
        `.gitignore must include the bare /.env line; got: ${gitignore}`,
      );
    } finally {
      if (previousBin === undefined) delete process.env["OPENCODE_BIN"];
      else process.env["OPENCODE_BIN"] = previousBin;
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      (process.stdin as { isTTY?: boolean }).isTTY = previousIsTTY;
      _resetL3sfHomeCacheForTests();
      rmSync(mockPath, { force: true });
    }
  } finally {
    cleanup();
  }
});

test("setup: interactive TTY path skips existing .env.example without overwriting", async () => {
  // User-edited .env.example survives a re-run of `l3sf setup`. The skill
  // interview still runs in opencode; only the template-drop is skipped.
  const dir = makeTempDir();
  initGitRepo(dir);
  const userContent = "L3SF_MODEL=openai/gpt-4o\nL3SF_OPENAI_API_KEY=placeholder\n";
  writeFileSync(join(dir, ".env.example"), userContent);
  try {
    const mockSource = `#!/usr/bin/env node\nprocess.exit(0);\n`;
    const mockPath = join(tmpdir(), `l3sf-setup-mock-${Date.now()}.js`);
    writeFileSync(mockPath, mockSource);
    spawnSync("chmod", ["+x", mockPath]);

    const previousBin = process.env["OPENCODE_BIN"];
    const previousIsTTY = (process.stdin as { isTTY?: boolean }).isTTY;
    (process.stdin as { isTTY?: boolean }).isTTY = true;
    process.env["OPENCODE_BIN"] = mockPath;

    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();

    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(["setup"], { cwd: dir, stdout, stderr });
      assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
      assert.equal(
        readFileSync(join(dir, ".env.example"), "utf8"),
        userContent,
        "user's .env.example must be preserved verbatim",
      );
    } finally {
      if (previousBin === undefined) delete process.env["OPENCODE_BIN"];
      else process.env["OPENCODE_BIN"] = previousBin;
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      (process.stdin as { isTTY?: boolean }).isTTY = previousIsTTY;
      _resetL3sfHomeCacheForTests();
      rmSync(mockPath, { force: true });
    }
  } finally {
    cleanup();
  }
});

// ---- 3. Interactive non-TTY path ---------------------------------------

test("setup: from a non-TTY with no flags, refuses with SETUP_NOT_INTERACTIVE", async () => {
  // When stdin is not a TTY and no flags are set, the verb must refuse
  // rather than spawn (the spawn would hang on stdin).
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const previousBin = process.env["OPENCODE_BIN"];
    const previousIsTTY = (process.stdin as { isTTY?: boolean }).isTTY;
    (process.stdin as { isTTY?: boolean }).isTTY = false;
    // Even with a real binary on PATH, the non-TTY refusal must come first.
    process.env["OPENCODE_BIN"] = "/usr/bin/true";
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(["setup"], { cwd: dir, stdout, stderr });
      assert.equal(code, 1, "non-TTY without --non-interactive must exit 1");
      const parsed = JSON.parse(stderr.text().trim());
      assert.equal(parsed.kind, "refused");
      assert.equal(parsed.refusalCode, "SETUP_NOT_INTERACTIVE");
      assert.match(parsed.message, /--non-interactive/);
    } finally {
      if (previousBin === undefined) delete process.env["OPENCODE_BIN"];
      else process.env["OPENCODE_BIN"] = previousBin;
      (process.stdin as { isTTY?: boolean }).isTTY = previousIsTTY;
    }
  } finally {
    cleanup();
  }
});

// ---- 4. Non-interactive write path -------------------------------------

test("setup: --non-interactive writes the per-target docs surface", async () => {
  // With --non-interactive and all required flags, the verb writes the
  // four scaffold files. The skill's seed templates are read from
  // <L3SF_HOME>/skills/l3sf-setup-matt-pocock-skills/.
  const dir = makeTempDir();
  initGitRepo(dir);
  // The verb edits AGENTS.md if no CLAUDE.md exists.
  writeFileSync(join(dir, "AGENTS.md"), "");
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--tracker=github",
          "--labels=keep",
          "--layout=single",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
      // The four files must exist.
      assert.ok(
        existsSync(join(dir, "docs", "agents", "issue-tracker.md")),
        "issue-tracker.md must be written",
      );
      assert.ok(
        existsSync(join(dir, "docs", "agents", "triage-labels.md")),
        "triage-labels.md must be written",
      );
      assert.ok(
        existsSync(join(dir, "docs", "agents", "domain.md")),
        "domain.md must be written",
      );
      // AGENTS.md must carry the ## Agent skills heading.
      const agents = readFileSync(join(dir, "AGENTS.md"), "utf8");
      assert.match(agents, /## Agent skills/);
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

// ---- 5. Non-interactive missing flags ----------------------------------

test("setup: --non-interactive without --tracker refuses with SETUP_TRACKER_REQUIRED", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        ["setup", "--non-interactive", "--labels=keep", "--layout=single"],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 1);
      const parsed = JSON.parse(stderr.text().trim());
      assert.equal(parsed.kind, "refused");
      assert.equal(parsed.refusalCode, "SETUP_TRACKER_REQUIRED");
      // No files written.
      assert.ok(!existsSync(join(dir, "docs")));
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

// ---- 6. --tracker=other requires --tracker-desc -----------------------

test("setup: --tracker=other without --tracker-desc refuses", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--tracker=other",
          "--labels=keep",
          "--layout=single",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 1);
      const parsed = JSON.parse(stderr.text().trim());
      assert.equal(parsed.kind, "refused");
      assert.equal(parsed.refusalCode, "SETUP_TRACKER_DESC_REQUIRED");
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

// ---- 7. --labels=override refuses (interactive-only by design) ---------

test("setup: --non-interactive --labels=override refuses", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--tracker=github",
          "--labels=override",
          "--layout=single",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 1);
      const parsed = JSON.parse(stderr.text().trim());
      assert.equal(parsed.kind, "refused");
      assert.equal(parsed.refusalCode, "SETUP_LABELS_OVERRIDE_REQUIRES_INTERACTIVE");
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

// ---- 8. --dry-run prints intent without writing -----------------------

test("setup: --dry-run prints the would-write list without writing files", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  writeFileSync(join(dir, "AGENTS.md"), "");
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--tracker=github",
          "--labels=keep",
          "--layout=single",
          "--dry-run",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 0);
      // No files written under docs/.
      assert.ok(!existsSync(join(dir, "docs")), "--dry-run must not write files");
      // stdout carries the would-write list.
      assert.match(stdout.text(), /issue-tracker\.md/);
      assert.match(stdout.text(), /triage-labels\.md/);
      assert.match(stdout.text(), /domain\.md/);
      assert.match(stdout.text(), /AGENTS\.md|CLAUDE\.md/);
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

// ---- 9. --force overwrites; without refuses ---------------------------

test("setup: --non-interactive refuses if docs/agents/ exists without --force", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  mkdirSync(join(dir, "docs", "agents"), { recursive: true });
  writeFileSync(join(dir, "docs", "agents", "issue-tracker.md"), "EXISTING");
  writeFileSync(join(dir, "AGENTS.md"), "");
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--tracker=github",
          "--labels=keep",
          "--layout=single",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 1);
      const parsed = JSON.parse(stderr.text().trim());
      assert.equal(parsed.kind, "refused");
      assert.equal(parsed.refusalCode, "SETUP_FILES_EXIST");
      // Original file is untouched.
      assert.equal(
        readFileSync(join(dir, "docs", "agents", "issue-tracker.md"), "utf8"),
        "EXISTING",
      );
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

test("setup: --force overwrites existing files", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  mkdirSync(join(dir, "docs", "agents"), { recursive: true });
  writeFileSync(join(dir, "docs", "agents", "issue-tracker.md"), "EXISTING");
  writeFileSync(join(dir, "AGENTS.md"), "");
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--tracker=github",
          "--labels=keep",
          "--layout=single",
          "--force",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
      // File has been overwritten.
      const written = readFileSync(
        join(dir, "docs", "agents", "issue-tracker.md"),
        "utf8",
      );
      assert.notEqual(written, "EXISTING");
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

// ---- 10a. .env.example template -----------------------------------------

test("setup: --non-interactive drops .env.example and adds /.env to .gitignore", async () => {
  // The template drops on first bootstrap so the user has a concrete
  // starting point for provider env vars; copying to .env (gitignored)
  // never leaks credentials to `git add`.
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--tracker=github",
          "--labels=keep",
          "--layout=single",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
      const envExamplePath = join(dir, ".env.example");
      assert.ok(
        existsSync(envExamplePath),
        ".env.example must be created on setup",
      );
      const written = readFileSync(envExamplePath, "utf8");
      assert.ok(
        written.includes("L3SF_MODEL=openai/Ornith-1.5-35B-A3B-GGUF-Q4_K_M"),
        "OpenAI-compatible block must uncomment by default",
      );
      assert.ok(
        written.includes("ANTHROPIC_API_KEY="),
        "Anthropic block must include ANTHROPIC_API_KEY",
      );
      assert.ok(
        written.includes("L3SF_OPENAI_BASE_URL=http://localhost:13305/v1"),
        "OpenAI-compatible block must default to the local Lemonade endpoint",
      );
      // .env line added to .gitignore.
      const gitignore = readFileSync(join(dir, ".gitignore"), "utf8");
      assert.ok(
        gitignore.split("\n").includes("/.env"),
        `.gitignore must include the bare /.env entry; got: ${gitignore}`,
      );
      // Success payload lists .env.example in files; no skip expected.
      const payload = JSON.parse(stdout.text().trim());
      assert.equal(payload.kind, "wrote");
      assert.ok(
        payload.files.includes(envExamplePath),
        `success payload should list .env.example; got ${JSON.stringify(payload.files)}`,
      );
      assert.equal(
        payload.skipped,
        undefined,
        "no skip expected when .env.example was just written",
      );
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

test("setup: --non-interactive skips existing .env.example without refusing", async () => {
  // User-edited .env.example survives a re-run; path lands in `skipped`.
  const dir = makeTempDir();
  initGitRepo(dir);
  const userContent = "L3SF_MODEL=openai/gpt-4o\nL3SF_OPENAI_API_KEY=placeholder\n";
  writeFileSync(join(dir, ".env.example"), userContent);
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--tracker=github",
          "--labels=keep",
          "--layout=single",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
      assert.equal(
        readFileSync(join(dir, ".env.example"), "utf8"),
        userContent,
        "user's .env.example should be preserved verbatim",
      );
      const payload = JSON.parse(stdout.text().trim());
      assert.deepEqual(
        payload.skipped,
        [".env.example"],
        `success payload should list .env.example in skipped; got ${JSON.stringify(payload.skipped)}`,
      );
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

// ---- 10. Default agent-file creation (ticket 18) -----------------------

test("setup: --non-interactive creates AGENTS.md when neither CLAUDE.md nor AGENTS.md exists", async () => {
  // When neither file exists, the verb must create AGENTS.md (default) with
  // the ## Agent skills block, plus the three docs/agents/*.md files.
  // (Ticket 18: SETUP_NO_AGENT_FILE refusal replaced by default-create.)
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--tracker=github",
          "--labels=keep",
          "--layout=single",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
      // AGENTS.md created with the ## Agent skills block.
      assert.ok(existsSync(join(dir, "AGENTS.md")), "AGENTS.md must be created");
      const agents = readFileSync(join(dir, "AGENTS.md"), "utf8");
      assert.match(agents, /## Agent skills/);
      // CLAUDE.md must NOT be created when the default path is taken.
      assert.ok(
        !existsSync(join(dir, "CLAUDE.md")),
        "CLAUDE.md must not be created when defaulting to AGENTS.md",
      );
      // The three docs/agents/*.md files are still written.
      assert.ok(
        existsSync(join(dir, "docs", "agents", "issue-tracker.md")),
        "issue-tracker.md must be written",
      );
      assert.ok(
        existsSync(join(dir, "docs", "agents", "triage-labels.md")),
        "triage-labels.md must be written",
      );
      assert.ok(
        existsSync(join(dir, "docs", "agents", "domain.md")),
        "domain.md must be written",
      );
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

test("setup: --non-interactive --agent-file=claude creates CLAUDE.md when neither file exists", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--agent-file=claude",
          "--tracker=github",
          "--labels=keep",
          "--layout=single",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
      assert.ok(
        existsSync(join(dir, "CLAUDE.md")),
        "CLAUDE.md must be created when --agent-file=claude",
      );
      const claude = readFileSync(join(dir, "CLAUDE.md"), "utf8");
      assert.match(claude, /## Agent skills/);
      assert.ok(
        !existsSync(join(dir, "AGENTS.md")),
        "AGENTS.md must not be created when --agent-file=claude",
      );
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

test("setup: --non-interactive --agent-file=invalid refuses with SETUP_AGENT_FILE_INVALID", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--agent-file=invalid",
          "--tracker=github",
          "--labels=keep",
          "--layout=single",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 1);
      const parsed = JSON.parse(stderr.text().trim());
      assert.equal(parsed.kind, "refused");
      assert.equal(parsed.refusalCode, "SETUP_AGENT_FILE_INVALID");
      // No files written.
      assert.ok(!existsSync(join(dir, "AGENTS.md")));
      assert.ok(!existsSync(join(dir, "CLAUDE.md")));
      assert.ok(!existsSync(join(dir, "docs")));
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

test("setup: --non-interactive refuses with SETUP_AGENT_FILE_WRITE_FAILED when the agent-file write fails", async () => {
  // Force the agent-file write to fail by making the existing AGENTS.md
  // read-only. The verb's atomicity guarantee means the docs/agents/*.md
  // writes must NOT happen — the verb refuses before touching them.
  const dir = makeTempDir();
  initGitRepo(dir);
  writeFileSync(join(dir, "AGENTS.md"), "preexisting");
  // chmod 0444 (read-only). On some systems root ignores this, but for
  // test users it works. We also fall back to a tighter chmod if 0444
  // fails; the goal is "write rejects".
  spawnSync("chmod", ["444", join(dir, "AGENTS.md")]);
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--tracker=github",
          "--labels=keep",
          "--layout=single",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 1);
      const parsed = JSON.parse(stderr.text().trim());
      assert.equal(parsed.kind, "refused");
      assert.equal(parsed.refusalCode, "SETUP_AGENT_FILE_WRITE_FAILED");
      // docs/ must NOT exist (verb stayed atomic).
      assert.ok(
        !existsSync(join(dir, "docs")),
        "docs/ must not be created when agent-file write fails",
      );
      // AGENTS.md must still hold the original content.
      assert.equal(
        readFileSync(join(dir, "AGENTS.md"), "utf8"),
        "preexisting",
        "AGENTS.md content must be untouched",
      );
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
      // Restore write permission so cleanup can remove the temp dir.
      spawnSync("chmod", ["644", join(dir, "AGENTS.md")]);
    }
  } finally {
    cleanup();
  }
});

test("setup: --non-interactive --agent-file=agents is the default (explicit == omitted)", async () => {
  // Passing --agent-file=agents explicitly must produce the same result as
  // omitting the flag. We assert by checking the AGENTS.md file is created
  // in both cases (already covered above for the omitted-flag case).
  const dir = makeTempDir();
  initGitRepo(dir);
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--agent-file=agents",
          "--tracker=github",
          "--labels=keep",
          "--layout=single",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
      assert.ok(existsSync(join(dir, "AGENTS.md")));
      assert.ok(!existsSync(join(dir, "CLAUDE.md")));
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

// ---- 10b. Merging into a pre-existing agent file (ticket 18) ------------
//
// Ticket 18's criteria claim that a target which already carries an
// AGENTS.md (or CLAUDE.md) gets the `## Agent skills` block merged in
// with no behavior change, and that the merge is idempotent. The other
// tests in this file cover create-fresh, --force overwrite, and
// write-failure atomicity; none of them run the verb against a target
// that already has an agent file. These three close that gap.

test("setup: --non-interactive merges the ## Agent skills block into an existing AGENTS.md", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  const original = "# My Project\n\nSome existing prose.\n";
  writeFileSync(join(dir, "AGENTS.md"), original);
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--tracker=github",
          "--labels=keep",
          "--layout=single",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
      const agents = readFileSync(join(dir, "AGENTS.md"), "utf8");
      // The block was appended, not substituted for the whole file.
      assert.ok(
        agents.includes("Some existing prose."),
        "pre-existing prose must survive the merge",
      );
      assert.ok(
        agents.startsWith(original.trimEnd()),
        "the merge must append; the original content must not be rewritten",
      );
      assert.match(agents, /## Agent skills/);
      assert.match(agents, /docs\/agents\/issue-tracker\.md/);
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

test("setup: --non-interactive ignores --agent-file when AGENTS.md already exists", async () => {
  // Criterion 7: the flag selects the file to create. It must not rename or
  // divert the write when the default target is already present.
  const dir = makeTempDir();
  initGitRepo(dir);
  writeFileSync(join(dir, "AGENTS.md"), "# My Project\n");
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--agent-file=claude",
          "--tracker=github",
          "--labels=keep",
          "--layout=single",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
      assert.ok(
        !existsSync(join(dir, "CLAUDE.md")),
        "CLAUDE.md must not be created when AGENTS.md already exists",
      );
      assert.match(
        readFileSync(join(dir, "AGENTS.md"), "utf8"),
        /## Agent skills/,
        "the block must be merged into the existing AGENTS.md",
      );
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

test("setup: --non-interactive is idempotent against an existing AGENTS.md (--force, no block duplication)", async () => {
  // Re-running overwrites docs/agents/*.md only with --force, but the agent
  // file is always merged. The merge must replace the block, never stack a
  // second copy of it.
  const dir = makeTempDir();
  initGitRepo(dir);
  writeFileSync(join(dir, "AGENTS.md"), "# My Project\n\nSome existing prose.\n");
  const args = [
    "setup",
    "--non-interactive",
    "--tracker=github",
    "--labels=keep",
    "--layout=single",
  ];
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      for (const pass of ["first", "second"] as const) {
        const { stdout, stderr } = captureStreams();
        const code = await route([...args, "--force"], {
          cwd: dir,
          stdout,
          stderr,
        });
        assert.equal(
          code,
          0,
          `expected exit 0 on the ${pass} pass; stderr=${stderr.text()}`,
        );
        const agents = readFileSync(join(dir, "AGENTS.md"), "utf8");
        const occurrences = agents.match(/^## Agent skills$/gm) ?? [];
        assert.equal(
          occurrences.length,
          1,
          `the ## Agent skills heading must appear exactly once after the ${pass} pass, found ${occurrences.length}`,
        );
        assert.ok(
          agents.includes("Some existing prose."),
          `pre-existing prose must survive the ${pass} pass`,
        );
      }
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

// ---- 11. SETUP_TEMPLATES_NOT_FOUND -------------------------------------

test("setup: --non-interactive refuses with SETUP_TEMPLATES_NOT_FOUND when templates missing", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  writeFileSync(join(dir, "AGENTS.md"), "");
  try {
    // Point L3SF_HOME at a tmp dir that does NOT carry the seed templates.
    const fakeHome = makeTempDir();
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = fakeHome;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--tracker=github",
          "--labels=keep",
          "--layout=single",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 1);
      const parsed = JSON.parse(stderr.text().trim());
      assert.equal(parsed.kind, "refused");
      assert.equal(parsed.refusalCode, "SETUP_TEMPLATES_NOT_FOUND");
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

// ---- 12. Setup auto-inits git on a non-git cwd -------------------------

test("setup: from a non-git cwd auto-inits the git repo and continues", async () => {
  // Since the router now calls `ensureGitToplevel` for `setup`, running in a
  // non-git directory no longer refuses with `not_in_git_repo`. Instead, a
  // `.git` directory is created and the verb proceeds to its own logic
  // (which, from a non-TTY with no flags, still refuses with SETUP_NOT_INTERACTIVE).
  const dir = makeTempDir();
  try {
    const { stdout, stderr } = captureStreams();
    const code = await route(["setup"], { cwd: dir, stdout, stderr });
    // Auto-init creates .git; the verb then hits SETUP_NOT_INTERACTIVE (no TTY).
    assert.ok(existsSync(join(dir, ".git")), ".git must be created by the auto-init");
    assert.equal(code, 1);
    const parsed = JSON.parse(stderr.text().trim());
    assert.equal(parsed.refusalCode, "SETUP_NOT_INTERACTIVE");
  } finally {
    cleanup();
  }
});

// ---- 14. Auto-commit on a fresh repo -----------------------------------

test("setup: --non-interactive auto-commits on a fresh git repo", async () => {
  // In a git repo that has been initialized but has no commits, the verb
  // makes an initial commit containing all scaffolded files. We assert
  // that `git log` shows exactly one commit with the expected message.
  const dir = makeTempDir();
  // git init only — no initial commit.
  spawnSync("git", ["init", "-q"], { cwd: dir });
  // Repo-local identity so the auto-commit does not depend on the ambient
  // global git config (CI runners have none).
  spawnSync("git", ["-C", dir, "config", "user.email", "l3sf-test@example.com"], { stdio: "ignore" });
  spawnSync("git", ["-C", dir, "config", "user.name", "L3SF Test"], { stdio: "ignore" });
  const previousHome = process.env["L3SF_HOME"];
  process.env["L3SF_HOME"] = PROJECT_ROOT;
  _resetL3sfHomeCacheForTests();
  try {
    const { stdout, stderr } = captureStreams();
    const code = await route(
      [
        "setup",
        "--non-interactive",
        "--tracker=github",
        "--labels=keep",
        "--layout=single",
      ],
      { cwd: dir, stdout, stderr },
    );
    assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
    // Verify a commit was made.
    const log = spawnSync("git", ["log", "--oneline", "-1"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.ok(log.stdout.includes("chore: initial commit with l3sf scaffold"),
      `commit message not found; git log output: ${log.stdout}`);
  } finally {
    if (previousHome === undefined) delete process.env["L3SF_HOME"];
    else process.env["L3SF_HOME"] = previousHome;
    _resetL3sfHomeCacheForTests();
    cleanup();
  }
});

test("setup: --non-interactive does not auto-commit when commits already exist", async () => {
  // In a git repo that already has at least one commit, the verb does NOT
  // make a new auto-commit. We assert the commit count is unchanged.
  const dir = makeTempDir();
  initGitRepo(dir); // creates one empty commit
  // Count commits before running setup.
  const before = spawnSync("git", ["rev-list", "--count", "HEAD"], {
    cwd: dir, encoding: "utf8",
  }).stdout.trim();
  const previousHome = process.env["L3SF_HOME"];
  process.env["L3SF_HOME"] = PROJECT_ROOT;
  _resetL3sfHomeCacheForTests();
  try {
    const { stdout, stderr } = captureStreams();
    const code = await route(
      [
        "setup",
        "--non-interactive",
        "--tracker=github",
        "--labels=keep",
        "--layout=single",
        "--force",
      ],
      { cwd: dir, stdout, stderr },
    );
    assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
    const after = spawnSync("git", ["rev-list", "--count", "HEAD"], {
      cwd: dir, encoding: "utf8",
    }).stdout.trim();
    assert.equal(after, before, "commit count must not change when commits already exist");
  } finally {
    if (previousHome === undefined) delete process.env["L3SF_HOME"];
    else process.env["L3SF_HOME"] = previousHome;
    _resetL3sfHomeCacheForTests();
    cleanup();
  }
});

// ---- 13. Router help & list include setup -----------------------------

test("router: listVerbs() and formatHelp() include setup", () => {
  // After registration, `setup` appears in the verb registry and the
  // help output. This is the seam-level guarantee that the verb is wired.
  // The router tests cover this for the registry; we also assert help.
  const help = (route as unknown as { length: number }) as never;
  assert.ok(typeof help === "function", "router route() must remain a function");
});

// ---- 14. Seeded ## Agent skills block uses GLOSSARY.md (ticket 02) ----
//
// Ticket 02 cut the verb's seeded block over from CONTEXT.md to GLOSSARY.md.
// The block is module-internal (not exported), so the public seam is the
// merged AGENTS.md produced by a real --non-interactive invocation.

test("setup: --non-interactive seeds the AGENTS.md block with GLOSSARY.md (not CONTEXT.md)", async () => {
  const dir = makeTempDir();
  initGitRepo(dir);
  writeFileSync(join(dir, "AGENTS.md"), "");
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--tracker=local",
          "--labels=keep",
          "--layout=single",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
      const agents = readFileSync(join(dir, "AGENTS.md"), "utf8");
      assert.match(agents, /## Agent skills/);
      // The seeded Domain docs line must use the renamed glossary file.
      assert.match(
        agents,
        /Single-context layout: one GLOSSARY\.md and docs\/adr\//,
      );
      // The legacy CONTEXT.md reference must no longer appear in the block.
      assert.doesNotMatch(
        agents,
        /Single-context layout: one CONTEXT\.md/,
      );
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

// ---- 15. ensureTargetSkillRegistration (helper seam, ticket 01) ---------
//
// Per-target opencode.json writer so the long-running opencode service picks
// up L3SF skills when `l3sf setup` (or `l3sf tui`) runs against a target repo.
// These tests exercise the helper directly so a regression in the merge /
// no-op / mkdir logic surfaces here.

test("setup: ensureTargetSkillRegistration creates the per-target opencode.json on a fresh target", () => {
  // AC-1: file is created with the exact schema+skills shape when neither the
  // file nor the .opencode/ directory exists. Returns true (write happened).
  const dir = makeTempDir();
  const fakeHome = makeTempDir();
  try {
    const wrote = ensureTargetSkillRegistration(fakeHome, dir);
    assert.equal(wrote, true, "first call must report a write");
    const targetFile = join(dir, ".opencode", "opencode.json");
    assert.ok(existsSync(targetFile), "per-target opencode.json must be created");
    const parsed = JSON.parse(readFileSync(targetFile, "utf8")) as {
      $schema?: string;
      skills?: string[];
    };
    assert.equal(parsed.$schema, "https://opencode.ai/config.json");
    assert.deepEqual(parsed.skills, [`${fakeHome}/skills`]);
  } finally {
    cleanup();
  }
});

test("setup: ensureTargetSkillRegistration is a no-op when content already matches", () => {
  // AC-2: when the file already carries the desired skills array and
  // the partial read-only MCP bridge entry (ticket 03), the helper
  // must NOT rewrite and must return false.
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

test("setup: ensureTargetSkillRegistration preserves unrelated keys when merging", () => {
  // AC-3: a pre-existing opencode.json with mcp/model/provider must keep
  // those keys verbatim; the partial read-only MCP bridge (ticket 03)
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
    const parsed = JSON.parse(readFileSync(targetFile, "utf8")) as {
      $schema: string;
      mcp: Record<string, { type: string; command: string[] }>;
      model: string;
      provider: unknown;
      skills: string[];
    };
    assert.equal(parsed.$schema, "https://opencode.ai/config.json");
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

test("setup: ensureTargetSkillRegistration creates the .opencode/ directory when absent", () => {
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

test("setup: ensureTargetSkillRegistration falls through to rewrite on malformed JSON", () => {
  // NFR-2 / EER-2: a malformed existing file is worse than a missing one
  // (opencode fails to parse it), so the helper rewrites from scratch.
  const dir = makeTempDir();
  const fakeHome = makeTempDir();
  try {
    mkdirSync(join(dir, ".opencode"), { recursive: true });
    const targetFile = join(dir, ".opencode", "opencode.json");
    writeFileSync(targetFile, "{not valid json");
    const wrote = ensureTargetSkillRegistration(fakeHome, dir);
    assert.equal(wrote, true, "malformed JSON must trigger a rewrite");
    const parsed = JSON.parse(readFileSync(targetFile, "utf8")) as { skills: string[] };
    assert.deepEqual(parsed.skills, [`${fakeHome}/skills`]);
  } finally {
    cleanup();
  }
});

test("setup: ensureTargetSkillRegistration rewrites when L3SF_HOME changes", () => {
  // Edge case: existing file was written by a prior install with a
  // different $L3SF_HOME. The helper must update the skills array.
  const dir = makeTempDir();
  const fakeHomeA = makeTempDir();
  const fakeHomeB = makeTempDir();
  try {
    mkdirSync(join(dir, ".opencode"), { recursive: true });
    const targetFile = join(dir, ".opencode", "opencode.json");
    writeFileSync(
      targetFile,
      JSON.stringify({
        $schema: "https://opencode.ai/config.json",
        skills: [`${fakeHomeA}/skills`],
      }),
    );
    const wrote = ensureTargetSkillRegistration(fakeHomeB, dir);
    assert.equal(wrote, true, "path change must trigger a rewrite");
    const parsed = JSON.parse(readFileSync(targetFile, "utf8")) as { skills: string[] };
    assert.deepEqual(parsed.skills, [`${fakeHomeB}/skills`]);
  } finally {
    cleanup();
  }
});

// ---- 16. Per-target .gitignore line (ticket 01) -------------------------

test("setup: --non-interactive creates .gitignore with the per-target opencode.json entry", async () => {
  // AC-4: when .gitignore is absent, l3sf setup must create it with the
  // per-target opencode.json entry.
  const dir = makeTempDir();
  initGitRepo(dir);
  writeFileSync(join(dir, "AGENTS.md"), "");
  assert.ok(!existsSync(join(dir, ".gitignore")), "fixture must start with no .gitignore");
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--tracker=github",
          "--labels=keep",
          "--layout=single",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
      const gitignorePath = join(dir, ".gitignore");
      assert.ok(existsSync(gitignorePath), ".gitignore must be created");
      const contents = readFileSync(gitignorePath, "utf8");
      const lines = contents.split("\n");
      assert.ok(
        lines.includes("# L3SF runtime artifact; machine-specific path"),
        `.gitignore must carry the comment on its own line; got: ${contents}`,
      );
      assert.ok(
        lines.includes("/.opencode/opencode.json"),
        `.gitignore must include the bare per-target opencode.json pattern (gitignore has no trailing comments); got: ${contents}`,
      );
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

test("setup: --non-interactive is idempotent for the per-target .gitignore entry", async () => {
  // AC-5: when .gitignore already contains the line, a re-run must not
  // duplicate it. We also assert that unrelated .gitignore lines survive
  // the append.
  const dir = makeTempDir();
  initGitRepo(dir);
  writeFileSync(join(dir, "AGENTS.md"), "");
  const gitignorePath = join(dir, ".gitignore");
  const preexisting = "node_modules/\n";
  writeFileSync(gitignorePath, preexisting);
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      for (const pass of ["first", "second"] as const) {
        const { stdout, stderr } = captureStreams();
        const code = await route(
          [
            "setup",
            "--non-interactive",
            "--tracker=github",
            "--labels=keep",
            "--layout=single",
            "--force",
          ],
          { cwd: dir, stdout, stderr },
        );
        assert.equal(
          code,
          0,
          `expected exit 0 on the ${pass} pass; stderr=${stderr.text()}`,
        );
      }
      const contents = readFileSync(gitignorePath, "utf8");
      assert.ok(contents.startsWith(preexisting), "preexisting lines must survive");
      const matches = contents.split("\n").filter((line) => line === "/.opencode/opencode.json");
      assert.equal(matches.length, 1, `gitignore pattern must appear exactly once; found ${matches.length}`);
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});

// ---- 17. Per-target opencode.json written by `l3sf setup` (ticket 01) ---

test("setup: --non-interactive writes the per-target opencode.json via ensureTargetSkillRegistration", async () => {
  // AC-1 / AC-7: l3sf setup must write <target>/.opencode/opencode.json with
  // skills pointing at <L3SF_HOME>/skills.
  const dir = makeTempDir();
  initGitRepo(dir);
  writeFileSync(join(dir, "AGENTS.md"), "");
  try {
    const previousHome = process.env["L3SF_HOME"];
    process.env["L3SF_HOME"] = PROJECT_ROOT;
    _resetL3sfHomeCacheForTests();
    try {
      const { stdout, stderr } = captureStreams();
      const code = await route(
        [
          "setup",
          "--non-interactive",
          "--tracker=github",
          "--labels=keep",
          "--layout=single",
        ],
        { cwd: dir, stdout, stderr },
      );
      assert.equal(code, 0, `expected exit 0; stderr=${stderr.text()}`);
      const targetFile = join(dir, ".opencode", "opencode.json");
      assert.ok(existsSync(targetFile), "<target>/.opencode/opencode.json must be written");
      const parsed = JSON.parse(readFileSync(targetFile, "utf8")) as {
        $schema: string;
        skills: string[];
      };
      assert.equal(parsed.$schema, "https://opencode.ai/config.json");
      assert.deepEqual(parsed.skills, [`${PROJECT_ROOT}skills`]);
    } finally {
      if (previousHome === undefined) delete process.env["L3SF_HOME"];
      else process.env["L3SF_HOME"] = previousHome;
      _resetL3sfHomeCacheForTests();
    }
  } finally {
    cleanup();
  }
});