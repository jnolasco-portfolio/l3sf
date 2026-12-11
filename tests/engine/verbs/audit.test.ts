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
  const dir = mkdtempSync(join(tmpdir(), "l3sf-audit-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makeEvent(overrides: Partial<{
  event_id: string;
  event_type: "transition" | "rejection" | "note";
  transition_id: string;
  from_state: string;
  to_state: string;
  timestamp: string;
}>): object {
  return {
    event_id: "evt-1",
    ticket_id: ".scratch/alpha/issues/01-first.md",
    event_type: "transition",
    transition_id: "T01",
    from_state: "needs-triage",
    to_state: "needs-info",
    actor_type: "agent",
    actor_id: "l3sf-triage",
    operation_id: "op-1",
    reason: "stub",
    evidence_refs: [],
    timestamp: "2026-09-18T12:00:00Z",
    ...overrides,
  };
}

function writeTicket(
  cwd: string,
  feature: string,
  nn: string,
  slug: string,
  status: string,
  events: readonly object[],
): void {
  const dir = join(cwd, ".scratch", feature, "issues");
  mkdirSync(dir, { recursive: true });
  const body = `Status: ${status}\n\n# ${nn}: ${slug}\n`;
  const audit = events.length === 0 ? "" : "\n\n## Audit\n" + events.map((e) => JSON.stringify(e)).join("\n") + "\n";
  writeFileSync(join(dir, `${nn}-${slug}.md`), body + audit);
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

test("audit: emits one JSON object per line for every audit event", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "alpha", "01", "first", "needs-info", [
      makeEvent({ event_id: "evt-1", timestamp: "2026-09-18T12:00:00Z" }),
      makeEvent({
        event_id: "evt-2",
        event_type: "transition",
        transition_id: "T05",
        from_state: "needs-info",
        to_state: "needs-triage",
        timestamp: "2026-09-18T12:01:00Z",
      }),
    ]);

    const result = runL3sf("audit", "01", `--cwd=${dir}`);
    assert.equal(result.status, 0);
    const lines = result.stdout.trim().split("\n");
    assert.equal(lines.length, 2);
    const e1 = JSON.parse(lines[0] ?? "{}");
    assert.equal(e1.event_id, "evt-1");
    assert.equal(e1.transition_id, "T01");
    const e2 = JSON.parse(lines[1] ?? "{}");
    assert.equal(e2.event_id, "evt-2");
    assert.equal(e2.transition_id, "T05");
  } finally {
    cleanup();
  }
});

test("audit: empty audit section produces empty stdout (not error)", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "alpha", "01", "first", "needs-triage", []);

    const result = runL3sf("audit", "01", `--cwd=${dir}`);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "");
  } finally {
    cleanup();
  }
});

test("audit: --event-type=<type> filters by event_type", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "alpha", "01", "first", "needs-info", [
      makeEvent({ event_id: "evt-1", event_type: "transition" }),
      makeEvent({
        event_id: "evt-2",
        event_type: "rejection",
        transition_id: "",
        timestamp: "2026-09-18T12:01:00Z",
      }),
    ]);

    const result = runL3sf("audit", "01", "--event-type=rejection", `--cwd=${dir}`);
    assert.equal(result.status, 0);
    const lines = result.stdout.trim().split("\n");
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0] ?? "{}").event_type, "rejection");
  } finally {
    cleanup();
  }
});

test("audit: missing NN exits 1 with TICKET_NOT_SPECIFIED", () => {
  const dir = makeTempDir();
  try {
    const result = runL3sf("audit", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_NOT_SPECIFIED");
    // Part 1 AC: usage line names <NN> so users know the verb requires a ticket number.
    assert.ok(
      parsed.message?.includes("<NN>"),
      "refusal message should name <NN> in the usage hint",
    );
  } finally {
    cleanup();
  }
});

test("audit: unknown ticket exits 1 with TICKET_NOT_FOUND", () => {
  const dir = makeTempDir();
  try {
    const result = runL3sf("audit", "99", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_NOT_FOUND");
  } finally {
    cleanup();
  }
});
