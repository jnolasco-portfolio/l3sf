// CLI-driven tests for `l3sf answer-gate <NN> --decision=<decision>
// [--feature=<slug>]` (ticket 04). The verb records a human-gate decision via
// the 13-step procedure (no LLM involved — the decision is supplied on the
// CLI), so these tests drive the real `bin/l3sf.ts` binary against fixture
// tickets on disk and assert:
//   1. a late-stage transition (spec-awaiting-human -> ready-to-implement via
//      T08) exits 0, rewrites the Status line, and appends exactly one
//      `transition` event carrying the decision's rationale under ## Audit
//   2. an illegal decision for the current state exits 1 with
//      INVALID_DECISION_FOR_STATE and appends a rejection event
//   3. a non-human-gate state refuses with TICKET_NOT_AT_HUMAN_GATE
//   4. a missing / ambiguous ticket exits 1 with TICKET_NOT_FOUND /
//      AMBIGUOUS_TICKET
//   5. no `.tmp` / `.lock` residue is left behind on the happy path

/* eslint-disable @typescript-eslint/no-explicit-any */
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

const PROJECT_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const CLI_PATH = join(PROJECT_ROOT, "bin", "l3sf.ts");
const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-answer-gate-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeTicket(
  dir: string,
  feature: string,
  nn: string,
  slug: string,
  content: string,
): string {
  const issuesDir = join(dir, ".scratch", feature, "issues");
  mkdirSync(issuesDir, { recursive: true });
  const path = join(issuesDir, `${nn}-${slug}.md`);
  writeFileSync(path, content);
  return path;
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
    env: { ...process.env },
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

function auditEvents(content: string): any[] {
  const section = content.split(/^##\s+Audit\s*$/m)[1] ?? "";
  return section
    .split(/\r?\n/)
    .map((l: string) => l.trim())
    .filter((l: string) => l.length > 0)
    .map((l: string) => JSON.parse(l));
}

const SPEC_GATE_TICKET = `Status: spec-awaiting-human

# 04: awaiting-human-decision

The Refine Sub-agent proposed a spec; the human must approve, request
changes, or reject it.

## Audit
`;

const HUMAN_DECISION_TICKET = `Status: awaiting-human-decision

# 04: awaiting-human-decision

A verification stop raised a human decision.

## Audit
`;

test("answer-gate: approve_refinement on a spec-awaiting-human ticket transitions via T08", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(
      dir,
      "engine-inversion",
      "04",
      "answer-gate-verb",
      SPEC_GATE_TICKET,
    );
    const result = runL3sf(
      "answer-gate",
      "04",
      "--decision=approve_refinement",
      "--spec-version=1.0.0",
      "--acceptance-criteria-version=1.0.0",
      `--rationale=spec looks complete`,
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );

    assert.equal(
      result.status,
      0,
      `expected exit 0 on a legal gate decision; got ${result.status}\n` +
        `stderr: ${result.stderr}\nstdout: ${result.stdout}`,
    );

    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "transition");
    assert.equal(summary.transition_id, "T08");
    assert.equal(summary.from_state, "spec-awaiting-human");
    assert.equal(summary.to_state, "ready-to-implement");

    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: ready-to-implement/m);
    const events = auditEvents(after);
    assert.equal(events.length, 1, `expected 1 audit event; got ${events.length}`);
    assert.equal(events[0].event_type, "transition");
    assert.equal(events[0].transition_id, "T08");
    assert.equal(events[0].actor_type, "human");
    assert.equal(events[0].actor_id, "human-answer-gate");
    assert.match(String(events[0].reason), /spec looks complete/);

    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
    assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");
  } finally {
    cleanup();
  }
});

test("answer-gate: ship on an awaiting-human-decision ticket transitions via T26", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(
      dir,
      "engine-inversion",
      "04",
      "answer-gate-verb",
      HUMAN_DECISION_TICKET,
    );
    const result = runL3sf(
      "answer-gate",
      "04",
      "--decision=ship",
      `--rationale=approve merge`,
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 0, `stderr: ${result.stderr}\nstdout: ${result.stdout}`);
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.transition_id, "T26");
    assert.equal(summary.to_state, "ready-to-merge");

    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: ready-to-merge/m);
    const events = auditEvents(after);
    assert.equal(events.length, 1);
    assert.equal(events[0].transition_id, "T26");
    assert.equal(events[0].actor_type, "human");
  } finally {
    cleanup();
  }
});

test("answer-gate: reject on a spec-awaiting-human ticket transitions via T10 to wontfix", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(
      dir,
      "engine-inversion",
      "04",
      "answer-gate-verb",
      SPEC_GATE_TICKET,
    );
    const result = runL3sf(
      "answer-gate",
      "04",
      "--decision=reject",
      "--spec-version=1.0.0",
      "--acceptance-criteria-version=1.0.0",
      `--rationale=out of scope`,
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.transition_id, "T10");
    assert.equal(summary.to_state, "wontfix");

    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: wontfix/m);
    const events = auditEvents(after);
    assert.equal(events.length, 1);
    assert.equal(events[0].transition_id, "T10");
  } finally {
    cleanup();
  }
});

test("answer-gate: approve_refinement without --spec-version exits 1 with SPEC_VERSION_REQUIRED", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "engine-inversion",
      "04",
      "answer-gate-verb",
      SPEC_GATE_TICKET,
    );
    const result = runL3sf(
      "answer-gate",
      "04",
      "--decision=approve_refinement",
      "--acceptance-criteria-version=1.0.0",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "SPEC_VERSION_REQUIRED");

    // The refusal is recorded as a rejection event; the ticket stays parked.
    const after = readFileSync(
      join(dir, ".scratch", "engine-inversion", "issues", "04-answer-gate-verb.md"),
      "utf8",
    );
    assert.match(after, /^Status: spec-awaiting-human/m);
    const events = auditEvents(after);
    assert.equal(events.length, 1);
    assert.equal(events[0].event_type, "rejection");
  } finally {
    cleanup();
  }
});

test("answer-gate: an illegal decision for the current state exits 1 with INVALID_DECISION_FOR_STATE", () => {
  const dir = makeTempDir();
  try {
    // `ship` is not legal from `spec-awaiting-human`: the spec gate only
    // accepts approve_refinement | request_changes | reject.
    writeTicket(
      dir,
      "engine-inversion",
      "04",
      "answer-gate-verb",
      SPEC_GATE_TICKET,
    );
    const result = runL3sf(
      "answer-gate",
      "04",
      "--decision=ship",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "INVALID_DECISION_FOR_STATE");
    assert.match(parsed.message, /ship/);
    assert.match(parsed.message, /spec-awaiting-human/);

    // The ticket is parked at spec-awaiting-human and the refusal was
    // recorded as a rejection event.
    const after = readFileSync(
      join(dir, ".scratch", "engine-inversion", "issues", "04-answer-gate-verb.md"),
      "utf8",
    );
    assert.match(after, /^Status: spec-awaiting-human/m);
    const events = auditEvents(after);
    assert.equal(events.length, 1);
    assert.equal(events[0].event_type, "rejection");
  } finally {
    cleanup();
  }
});

test("answer-gate: a non-human-gate state exits 1 with TICKET_NOT_AT_HUMAN_GATE", () => {
  const dir = makeTempDir();
  try {
    // `needs-triage` is not a human-gate state — only spec-awaiting-human,
    // awaiting-human-decision, and ready-to-merge qualify.
    writeTicket(
      dir,
      "engine-inversion",
      "04",
      "answer-gate-verb",
      `Status: needs-triage\n\n# 04\n\n## Audit\n`,
    );
    const result = runL3sf(
      "answer-gate",
      "04",
      "--decision=approve_refinement",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_NOT_AT_HUMAN_GATE");
    assert.match(parsed.message, /needs-triage/);
  } finally {
    cleanup();
  }
});

test("answer-gate: a missing ticket exits 1 with TICKET_NOT_FOUND", () => {
  const dir = makeTempDir();
  try {
    const result = runL3sf(
      "answer-gate",
      "99",
      "--decision=approve_refinement",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_NOT_FOUND");
  } finally {
    cleanup();
  }
});

test("answer-gate: an unknown --decision exits 1 with INVALID_DECISION", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "engine-inversion",
      "04",
      "answer-gate-verb",
      SPEC_GATE_TICKET,
    );
    const result = runL3sf(
      "answer-gate",
      "04",
      "--decision=bogus",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "INVALID_DECISION");
  } finally {
    cleanup();
  }
});

test("answer-gate: no NN exits 1 with TICKET_NOT_SPECIFIED", () => {
  const result = runL3sf("answer-gate", "--decision=ship");
  assert.equal(result.status, 1);
  const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
  assert.equal(parsed.refusalCode, "TICKET_NOT_SPECIFIED");
});