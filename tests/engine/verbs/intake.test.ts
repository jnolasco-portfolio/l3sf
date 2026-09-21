// CLI-driven tests for `dsf intake --feature=<slug> --identity=<id>
// [--explicit-nn=<NN>]` (ticket 04). The verb adopts a brand-new ticket from a
// raw body file through the existing intake pipeline and immediately dispatches
// the Triage worker. These tests drive the real `bin/dsf.ts` binary with the
// mock opencode binary (replay driver) so the triage dispatch is exercised
// end-to-end:
//   1. a readable non-DSF body intakes and dispatches (T02) in one verb
//   2. --explicit-nn pins the NN used for the mirror filename
//   3. a wayfinder body refuses before anything is staged
//   4. a refuse body during dispatch parks the ticket at needs-triage and
//      exits 1 with INTAKE_DISPATCH_REFUSED
//   5. missing --feature / --identity / identity file / colliding --explicit-nn
//      each exit 1 with the documented code
//   6. no `.tmp` / `.lock` residue after any run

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
const CLI_PATH = join(PROJECT_ROOT, "bin", "dsf.ts");
const DRIVER_PATH = join(PROJECT_ROOT, "tests", "engine", "replay-driver.mjs");
const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsf-intake-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runDsf(env: Record<string, string>, ...args: string[]): CliResult {
  const result = spawnSync(TSX_BIN, [CLI_PATH, ...args], {
    encoding: "utf8",
    cwd: PROJECT_ROOT,
    env: { ...process.env, ...env },
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

function writeBody(dir: string, contents: string, name = "raw-body.md"): string {
  mkdirSync(join(dir, "inbox"), { recursive: true });
  const path = join(dir, "inbox", name);
  writeFileSync(path, contents);
  return path;
}

function writeCannedEnvelope(dir: string, envelope: object): string {
  const path = join(dir, "canned-envelope.json");
  writeFileSync(path, JSON.stringify(envelope));
  return path;
}

function triageAcceptEnvelope(): object {
  return {
    operation_id: "op-replay-triage-1",
    ticket_id: ".scratch/engine-inversion/issues/04-intake-verb.md",
    agent: "dsf-triage",
    status: "succeeded",
    proposed_state: "ready-to-spec",
    current_state_observed: "needs-triage",
    reason: "valid request: intake-driven triage dispatch, in scope",
    output_artifacts: [],
    evidence_refs: [],
    warnings: [],
    errors: [],
    created_at: "2026-09-18T12:00:00Z",
    kind: "triage",
    triage_analysis: {
      classification: {
        work_type: "feature",
        urgency: "medium",
        impact: "medium",
        dependencies: [],
        risks: [],
      },
      duplicate_analysis: {
        is_duplicate: false,
        candidate_ticket_ids: [],
        similarity_reason: "no similar ticket",
        recommended_action: "continue_investigation",
      },
    },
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

const SIMPLE_BODY = [
  "Status: needs-triage",
  "",
  "# Trailing Braces in Arithmetic Spec",
  "",
  "Investigate how the parser handles trailing closing braces in arithmetic",
  "expressions and update the spec accordingly.",
  "",
].join("\n");

test("intake: a readable body intakes and dispatches the Triage Sub-agent (T02)", () => {
  const dir = makeTempDir();
  try {
    const bodyPath = writeBody(dir, SIMPLE_BODY);
    const envelopePath = writeCannedEnvelope(dir, triageAcceptEnvelope());

    const result = runDsf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        DSF_REPLAY_ENVELOPE: envelopePath,
      },
      "intake",
      "--feature=engine-inversion",
      `--identity=${bodyPath}`,
      `--cwd=${dir}`,
    );

    assert.equal(
      result.status,
      0,
      `expected exit 0; got ${result.status}\nstderr: ${result.stderr}\nstdout: ${result.stdout}`,
    );
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "intaked");
    assert.equal(summary.nn, "01");
    assert.equal(summary.transition_id, "T02");
    assert.equal(summary.from_state, "needs-triage");
    assert.equal(summary.to_state, "ready-to-spec");
    assert.match(summary.mirror_path, /01-trailing-braces-in-arithmetic-spec\.md$/);

    const ticketPath = join(
      dir,
      ".scratch",
      "engine-inversion",
      "issues",
      "01-trailing-braces-in-arithmetic-spec.md",
    );
    assert.ok(existsSync(ticketPath), "mirror ticket must exist");
    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: needs-triage/m);

    const events = auditEvents(after);
    assert.equal(events.length, 2, `expected 2 audit events; got ${events.length}`);
    assert.equal(events[0].event_type, "note");
    assert.equal(events[1].event_type, "transition");
    assert.equal(events[1].transition_id, "T02");

    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
    assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");
  } finally {
    cleanup();
  }
});

test("intake: --explicit-nn pins the mirror filename NN", () => {
  const dir = makeTempDir();
  try {
    const bodyPath = writeBody(dir, SIMPLE_BODY);
    const envelopePath = writeCannedEnvelope(dir, triageAcceptEnvelope());

    const result = runDsf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        DSF_REPLAY_ENVELOPE: envelopePath,
      },
      "intake",
      "--feature=engine-inversion",
      `--identity=${bodyPath}`,
      "--explicit-nn=42",
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 0, `expected exit 0; stderr: ${result.stderr}`);
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.nn, "42");
    assert.match(summary.mirror_path, /42-trailing-braces-in-arithmetic-spec\.md$/);
    const ticketPath = join(
      dir,
      ".scratch",
      "engine-inversion",
      "issues",
      "42-trailing-braces-in-arithmetic-spec.md",
    );
    assert.ok(existsSync(ticketPath));
  } finally {
    cleanup();
  }
});

const WAYFINDER_BODY = [
  "Type: research",
  "Status: claimed",
  "Blocked by: 01, 02",
  "",
  "# Question",
  "What do we think about X?",
  "",
].join("\n");

test("intake: a wayfinder body refuses before anything is staged", () => {
  const dir = makeTempDir();
  try {
    const bodyPath = writeBody(dir, WAYFINDER_BODY);
    const result = runDsf(
      {},
      "intake",
      "--feature=engine-inversion",
      `--identity=${bodyPath}`,
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "INTAKE_REFUSED");
    assert.match(parsed.message, /intake\.not_a_dsf_ticket/);

    const issuesDir = join(dir, ".scratch", "engine-inversion", "issues");
    assert.ok(
      !existsSync(issuesDir),
      "no mirror may be staged for a refused body",
    );
  } finally {
    cleanup();
  }
});

test("intake: a rejected triage dispatch rolls back the staged ticket and exits 1 with INTAKE_DISPATCH_REFUSED", () => {
  const dir = makeTempDir();
  try {
    const bodyPath = writeBody(dir, SIMPLE_BODY);
    const rejectingEnvelope = {
      ...triageAcceptEnvelope(),
      proposed_state: "done",
      reason: "attempting to skip straight to done",
    };
    const envelopePath = writeCannedEnvelope(dir, rejectingEnvelope);

    const result = runDsf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        DSF_REPLAY_ENVELOPE: envelopePath,
      },
      "intake",
      "--feature=engine-inversion",
      `--identity=${bodyPath}`,
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "INTAKE_DISPATCH_REFUSED");
    assert.match(parsed.message, /not a legal Phase 1 transition/);

    // Intake is all-or-nothing: the exclusively-created mirror must be removed
    // so a retry of the same intake finds a clean feature instead of a stale
    // `needs-triage` orphan that makes NN 01 refuse with INTAKE_WRITE_FAILED.
    const ticketPath = join(
      dir,
      ".scratch",
      "engine-inversion",
      "issues",
      "01-trailing-braces-in-arithmetic-spec.md",
    );
    assert.equal(existsSync(ticketPath), false, "staged ticket must be rolled back on a refused triage dispatch");

    // And a re-intake of the same body reaches the dispatch stage again
    // (INTAKE_DISPATCH_REFUSED from the same rejecting envelope) instead of
    // being blocked by a stale ticket as INTAKE_WRITE_FAILED — the regression
    // that rollback fixes.
    const retry = runDsf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        DSF_REPLAY_ENVELOPE: envelopePath,
      },
      "intake",
      "--feature=engine-inversion",
      `--identity=${bodyPath}`,
      `--cwd=${dir}`,
    );
    assert.equal(retry.status, 1);
    const retryParsed = JSON.parse(retry.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(retryParsed.refusalCode, "INTAKE_DISPATCH_REFUSED");
    assert.equal(existsSync(ticketPath), false, "retry must also roll back");
  } finally {
    cleanup();
  }
});

test("intake: missing --feature exits 1 with INTAKE_FEATURE_REQUIRED", () => {
  const dir = makeTempDir();
  try {
    const bodyPath = writeBody(dir, SIMPLE_BODY);
    const result = runDsf({}, "intake", `--identity=${bodyPath}`, `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "INTAKE_FEATURE_REQUIRED");
  } finally {
    cleanup();
  }
});

test("intake: missing --identity exits 1 with INTAKE_IDENTITY_REQUIRED", () => {
  const dir = makeTempDir();
  try {
    const result = runDsf({}, "intake", "--feature=engine-inversion", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "INTAKE_IDENTITY_REQUIRED");
  } finally {
    cleanup();
  }
});

test("intake: a missing identity file exits 1 with INTAKE_SOURCE_NOT_FOUND", () => {
  const dir = makeTempDir();
  try {
    const result = runDsf(
      {},
      "intake",
      "--feature=engine-inversion",
      "--identity=/does/not/exist.md",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "INTAKE_SOURCE_NOT_FOUND");
  } finally {
    cleanup();
  }
});

test("intake: a colliding --explicit-nn exits 1 with INTAKE_WRITE_FAILED", () => {
  const dir = makeTempDir();
  try {
    const bodyPath = writeBody(dir, SIMPLE_BODY);
    const issuesDir = join(dir, ".scratch", "engine-inversion", "issues");
    mkdirSync(issuesDir, { recursive: true });
    writeFileSync(
      join(issuesDir, "42-existing.md"),
      "Status: needs-triage\n\n# 42\n\n## Audit\n",
    );

    const result = runDsf(
      { OPENCODE_BIN: DRIVER_PATH },
      "intake",
      "--feature=engine-inversion",
      `--identity=${bodyPath}`,
      "--explicit-nn=42",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "INTAKE_WRITE_FAILED");
    assert.match(parsed.message, /already exists in feature/);
  } finally {
    cleanup();
  }
});

test("intake: an invalid --idle-timeout exits 1 with INVALID_IDLE_TIMEOUT", () => {
  const dir = makeTempDir();
  try {
    const result = runDsf(
      {},
      "intake",
      "--feature=engine-inversion",
      "--identity=/tmp/does-not-matter.md",
      `--cwd=${dir}`,
      "--idle-timeout=not-a-number",
    );
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "INVALID_IDLE_TIMEOUT");
  } finally {
    cleanup();
  }
});