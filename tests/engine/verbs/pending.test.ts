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
  const dir = mkdtempSync(join(tmpdir(), "l3sf-pending-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeTicket(
  cwd: string,
  feature: string,
  nn: string,
  slug: string,
  status: string,
): void {
  const dir = join(cwd, ".scratch", feature, "issues");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${nn}-${slug}.md`),
    `Status: ${status}\n\n# ${nn}: ${slug}\n\n## Audit\n`,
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

test("pending: default lists every human-gate state", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "alpha", "01", "spec", "spec-awaiting-human");
    writeTicket(dir, "alpha", "02", "merge", "ready-to-merge");
    writeTicket(dir, "alpha", "03", "q", "awaiting-human-decision");
    writeTicket(dir, "alpha", "04", "active", "ready-to-implement");
    writeTicket(dir, "alpha", "05", "done", "done");

    const result = runL3sf("pending", `--cwd=${dir}`);
    assert.equal(result.status, 0);
    const out = result.stdout;
    assert.match(out, /01-spec\.md/);
    assert.match(out, /02-merge\.md/);
    assert.match(out, /03-q\.md/);
    assert.doesNotMatch(out, /04-active\.md/);
    assert.doesNotMatch(out, /05-done\.md/);
  } finally {
    cleanup();
  }
});

test("pending: --approvals filters to spec-awaiting-human and ready-to-merge", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "alpha", "01", "spec", "spec-awaiting-human");
    writeTicket(dir, "alpha", "02", "merge", "ready-to-merge");
    writeTicket(dir, "alpha", "03", "q", "awaiting-human-decision");

    const result = runL3sf("pending", "--approvals", `--cwd=${dir}`);
    assert.equal(result.status, 0);
    const out = result.stdout;
    assert.match(out, /01-spec\.md/);
    assert.match(out, /02-merge\.md/);
    assert.doesNotMatch(out, /03-q\.md/);
  } finally {
    cleanup();
  }
});

test("pending: --questions filters to awaiting-human-decision only", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "alpha", "01", "spec", "spec-awaiting-human");
    writeTicket(dir, "alpha", "02", "merge", "ready-to-merge");
    writeTicket(dir, "alpha", "03", "q", "awaiting-human-decision");

    const result = runL3sf("pending", "--questions", `--cwd=${dir}`);
    assert.equal(result.status, 0);
    const out = result.stdout;
    assert.match(out, /03-q\.md/);
    assert.doesNotMatch(out, /01-spec\.md/);
    assert.doesNotMatch(out, /02-merge\.md/);
  } finally {
    cleanup();
  }
});

test("pending: --approvals and --questions together is a refusal", () => {
  const dir = makeTempDir();
  try {
    const result = runL3sf(
      "pending",
      "--approvals",
      "--questions",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "PENDING_FILTER_CONFLICT");
  } finally {
    cleanup();
  }
});

test("pending: --format=json emits one JSON object per pending ticket", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "alpha", "01", "spec", "spec-awaiting-human");
    writeTicket(dir, "alpha", "02", "merge", "ready-to-merge");

    const result = runL3sf(
      "pending",
      "--approvals",
      "--format=json",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 0);
    const lines = result.stdout.trim().split("\n");
    assert.equal(lines.length, 2);
    const states = lines.map((l) => JSON.parse(l).state).sort();
    assert.deepEqual(states, ["ready-to-merge", "spec-awaiting-human"]);
  } finally {
    cleanup();
  }
});

test("pending: prints '(no pending human gates)' when none match", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "alpha", "01", "active", "ready-to-implement");

    const result = runL3sf("pending", `--cwd=${dir}`);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /no pending human gates/);
  } finally {
    cleanup();
  }
});
