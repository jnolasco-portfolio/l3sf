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
  const dir = mkdtempSync(join(tmpdir(), "l3sf-tickets-"));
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

test("tickets: lists every ticket across features with path and status", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "alpha", "01", "first", "needs-triage");
    writeTicket(dir, "beta", "02", "second", "ready-to-spec");

    const result = runL3sf("tickets", `--cwd=${dir}`);
    assert.equal(result.status, 0);
    const out = result.stdout;
    assert.match(out, /\.scratch\/alpha\/issues\/01-first\.md/);
    assert.match(out, /needs-triage/);
    assert.match(out, /\.scratch\/beta\/issues\/02-second\.md/);
    assert.match(out, /ready-to-spec/);
  } finally {
    cleanup();
  }
});

test("tickets: --feature=<slug> restricts to one feature", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "alpha", "01", "first", "needs-triage");
    writeTicket(dir, "beta", "02", "second", "ready-to-spec");

    const result = runL3sf("tickets", "--feature=alpha", `--cwd=${dir}`);
    assert.equal(result.status, 0);
    const out = result.stdout;
    assert.match(out, /01-first\.md/);
    assert.doesNotMatch(out, /02-second\.md/);
  } finally {
    cleanup();
  }
});

test("tickets: --format=json emits line-delimited JSON with feature, nn, slug, path, status", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "alpha", "01", "first", "needs-triage");

    const result = runL3sf("tickets", "--format=json", `--cwd=${dir}`);
    assert.equal(result.status, 0);
    const row = JSON.parse(result.stdout.trim());
    assert.deepEqual(row, {
      feature: "alpha",
      nn: "01",
      slug: "first",
      path: ".scratch/alpha/issues/01-first.md",
      status: "needs-triage",
    });
  } finally {
    cleanup();
  }
});

test("tickets: prints '(no tickets)' when .scratch/ has no features", () => {
  const dir = makeTempDir();
  try {
    const result = runL3sf("tickets", `--cwd=${dir}`);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /no tickets/);
  } finally {
    cleanup();
  }
});
