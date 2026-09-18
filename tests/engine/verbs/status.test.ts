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
const CLI_PATH = join(PROJECT_ROOT, "bin", "dsf.ts");
const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsf-status-"));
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
  auditEvents: readonly object[] = [],
): void {
  const dir = join(cwd, ".scratch", feature, "issues");
  mkdirSync(dir, { recursive: true });
  const auditLines =
    auditEvents.length === 0
      ? ""
      : "\n\n## Audit\n" +
        auditEvents.map((e) => JSON.stringify(e)).join("\n") +
        "\n";
  writeFileSync(
    join(dir, `${nn}-${slug}.md`),
    `Status: ${status}\n\n# ${nn}: ${slug}\n${auditLines}`,
  );
}

function makeAuditEvent(timestamp: string): object {
  return {
    event_id: `evt-${timestamp}`,
    ticket_id: "x",
    event_type: "transition",
    transition_id: "T01",
    from_state: "needs-triage",
    to_state: "needs-info",
    actor_type: "agent",
    actor_id: "dsf-triage",
    operation_id: "op-1",
    reason: "stub",
    evidence_refs: [],
    timestamp,
  };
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

test("status: lists every ticket across all features by default", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "alpha", "01", "first", "needs-triage");
    writeTicket(dir, "alpha", "02", "second", "ready-to-spec");
    writeTicket(dir, "beta", "01", "third", "done");

    const result = runDsf("status", `--cwd=${dir}`);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const out = result.stdout;
    assert.match(out, /01-first\.md/);
    assert.match(out, /02-second\.md/);
    assert.match(out, /01-third\.md/);
    assert.match(out, /needs-triage/);
    assert.match(out, /ready-to-spec/);
    assert.match(out, /done/);
  } finally {
    cleanup();
  }
});

test("status: --feature=<slug> restricts output to that feature", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "alpha", "01", "first", "needs-triage");
    writeTicket(dir, "beta", "01", "third", "done");

    const result = runDsf("status", "--feature=alpha", `--cwd=${dir}`);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /01-first\.md/);
    assert.doesNotMatch(result.stdout, /01-third\.md/);
  } finally {
    cleanup();
  }
});

test("status: shows the last audit timestamp when present", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "alpha", "01", "first", "needs-info", [
      makeAuditEvent("2026-09-18T12:00:00Z"),
    ]);

    const result = runDsf("status", `--cwd=${dir}`);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /2026-09-18T12:00:00Z/);
  } finally {
    cleanup();
  }
});

test("status: --format=json emits line-delimited JSON rows", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "alpha", "01", "first", "needs-triage");

    const result = runDsf("status", "--format=json", `--cwd=${dir}`);
    assert.equal(result.status, 0);
    const lines = result.stdout.trim().split("\n");
    assert.equal(lines.length, 1);
    const row = JSON.parse(lines[0] ?? "{}");
    assert.equal(row.feature, "alpha");
    assert.equal(row.nn, "01");
    assert.equal(row.slug, "first");
    assert.equal(row.status, "needs-triage");
    assert.equal(row.path, ".scratch/alpha/issues/01-first.md");
    assert.equal(row.lastAuditTimestamp, "");
  } finally {
    cleanup();
  }
});

test("status: prints '(no tickets)' when no .scratch/ exists", () => {
  const dir = makeTempDir();
  try {
    const result = runDsf("status", `--cwd=${dir}`);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /no tickets/);
  } finally {
    cleanup();
  }
});
