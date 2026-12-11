// CLI-driven tests for `l3sf tick <NN> [--feature=<slug>] [--on-gate=<mode>]
// [--dry-run] [--json] [--max-wallclock=<duration>]` (F1 of the
// l3sf-automation-features plan). The verb reads a ticket's state and:
//   - dispatches the resolved Sub-agent once (when the state is
//     dispatchable),
//   - reports / pauses / skips a human-gate state (--on-gate=report|pause|skip),
//   - refuses a terminal / needs-info / wontfix state,
//   - prints a dry-run prediction without running a worker,
//   - caps the wallclock the dispatch is allowed to consume.
//
// These tests drive the real `bin/l3sf.ts` binary with the mock opencode
// replay driver so the dispatch path is exercised end-to-end without an
// LLM, mirroring the resume / dispatch verb test shape.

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
const DRIVER_PATH = join(PROJECT_ROOT, "tests", "engine", "replay-driver.mjs");
const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-tick-"));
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

function writeCannedEnvelope(dir: string, envelope: object): string {
  const path = join(dir, "canned-envelope.json");
  writeFileSync(path, JSON.stringify(envelope));
  return path;
}

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runL3sf(
  env: Record<string, string>,
  ...args: string[]
): CliResult {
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

function auditEvents(content: string): unknown[] {
  const section = content.split(/^##\s+Audit\s*$/m)[1] ?? "";
  return section
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((l) => JSON.parse(l));
}

const FRESH_TICKET = `Status: needs-triage

# 01: tick-verb

A ticket primed for the Triage dispatch.

## Audit
`;

function triageAcceptEnvelope(): object {
  return {
    operation_id: "op-replay-triage-1",
    ticket_id: ".scratch/engine-inversion/issues/01-tick-verb.md",
    agent: "l3sf-triage",
    status: "succeeded",
    proposed_state: "ready-to-spec",
    current_state_observed: "needs-triage",
    reason: "valid request: tick-driven triage dispatch",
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
      body_quote: "A ticket primed for the Triage dispatch.",
    },
  };
}

// ---- AC-T01 ----
test("tick: needs-triage dispatches the Triage Sub-agent and exits 0", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(
      dir,
      "engine-inversion",
      "01",
      "tick-verb",
      FRESH_TICKET,
    );
    const envelopePath = writeCannedEnvelope(dir, triageAcceptEnvelope());

    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: envelopePath,
      },
      "tick",
      "01",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );
    assert.equal(
      result.status,
      0,
      `expected exit 0; got ${result.status}\nstderr: ${result.stderr}`,
    );
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "transition");
    assert.equal(summary.transition_id, "T02");
    assert.equal(summary.from_state, "needs-triage");
    assert.equal(summary.to_state, "ready-to-spec");

    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: ready-to-spec/m);
    const events = auditEvents(after);
    assert.equal(events.length, 1);
  } finally {
    cleanup();
  }
});

// ---- AC-T02 ----
test("tick: spec-awaiting-human with --on-gate=report prints the gate hint and exits 0", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(
      dir,
      "engine-inversion",
      "01",
      "tick-verb",
      `Status: spec-awaiting-human\n\n# 01\n\n## Audit\n`,
    );
    const result = runL3sf(
      {},
      "tick",
      "01",
      "--feature=engine-inversion",
      "--on-gate=report",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 0);
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "awaiting_human_decision");
    assert.equal(summary.state, "spec-awaiting-human");
    assert.match(summary.next_command, /l3sf answer-gate 01 --decision=/);
    // No audit event written.
    const events = auditEvents(readFileSync(ticketPath, "utf8"));
    assert.equal(events.length, 0);
  } finally {
    cleanup();
  }
});

// ---- AC-T03 ----
test("tick: spec-awaiting-human with --on-gate=pause produces no stdout and exits 0", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "engine-inversion",
      "01",
      "tick-verb",
      `Status: spec-awaiting-human\n\n# 01\n\n## Audit\n`,
    );
    const result = runL3sf(
      {},
      "tick",
      "01",
      "--feature=engine-inversion",
      "--on-gate=pause",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "", "pause mode must produce no stdout");
  } finally {
    cleanup();
  }
});

// ---- AC-T04 ----
test("tick: spec-awaiting-human with --on-gate=skip produces no stdout and exits 0", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "engine-inversion",
      "01",
      "tick-verb",
      `Status: spec-awaiting-human\n\n# 01\n\n## Audit\n`,
    );
    const result = runL3sf(
      {},
      "tick",
      "01",
      "--feature=engine-inversion",
      "--on-gate=skip",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "", "skip mode must produce no stdout");
  } finally {
    cleanup();
  }
});

// ---- AC-T05 / AC-T06 ----
test("tick: a terminal state (done) refuses with TICKET_TERMINAL and exits 1", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "engine-inversion",
      "01",
      "tick-verb",
      `Status: done\n\n# 01\n\n## Audit\n`,
    );
    const result = runL3sf(
      {},
      "tick",
      "01",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_TERMINAL");
  } finally {
    cleanup();
  }
});

test("tick: a terminal state (wontfix) refuses with TICKET_TERMINAL and exits 1", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "engine-inversion",
      "01",
      "tick-verb",
      `Status: wontfix\n\n# 01\n\n## Audit\n`,
    );
    const result = runL3sf(
      {},
      "tick",
      "01",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_TERMINAL");
  } finally {
    cleanup();
  }
});

// ---- AC-T07 ----
test("tick: awaiting-human-decision follows the --on-gate branch (no dispatch)", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(
      dir,
      "engine-inversion",
      "01",
      "tick-verb",
      `Status: awaiting-human-decision\n\n# 01\n\n## Audit\n`,
    );
    const result = runL3sf(
      {},
      "tick",
      "01",
      "--feature=engine-inversion",
      "--on-gate=report",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 0);
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "awaiting_human_decision");
    assert.equal(summary.state, "awaiting-human-decision");
    const events = auditEvents(readFileSync(ticketPath, "utf8"));
    assert.equal(events.length, 0, "no audit event on a gate-state tick");
  } finally {
    cleanup();
  }
});

// ---- AC-T08 ----
test("tick: needs-info refuses with TICKET_NOT_RESUMABLE and writes no audit event", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(
      dir,
      "engine-inversion",
      "01",
      "tick-verb",
      `Status: needs-info\n\n# 01\n\n## Audit\n`,
    );
    const result = runL3sf(
      {},
      "tick",
      "01",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_NOT_RESUMABLE");
    assert.match(parsed.message, /needs-info/);
    const events = auditEvents(readFileSync(ticketPath, "utf8"));
    assert.equal(events.length, 0);
  } finally {
    cleanup();
  }
});

// ---- AC-T15 ----
test("tick: --dry-run prints a prediction and writes nothing", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(
      dir,
      "engine-inversion",
      "01",
      "tick-verb",
      FRESH_TICKET,
    );
    const result = runL3sf(
      {},
      "tick",
      "01",
      "--feature=engine-inversion",
      "--dry-run",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 0);
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "dry_run");
    assert.equal(summary.role, "triage");
    assert.equal(summary.from_state, "needs-triage");
    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: needs-triage/m, "status must not have advanced");
    const events = auditEvents(after);
    assert.equal(events.length, 0, "no audit event on dry-run");
  } finally {
    cleanup();
  }
});

// ---- AC-T16 / AC-T17 ----
test("tick: a missing ticket exits 1 with TICKET_NOT_FOUND", () => {
  const dir = makeTempDir();
  try {
    const result = runL3sf(
      {},
      "tick",
      "99",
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

test("tick: ambiguous NN across features exits 1 with AMBIGUOUS_TICKET", () => {
  const dir = makeTempDir();
  try {
    const aDir = join(dir, ".scratch", "feature-a", "issues");
    mkdirSync(aDir, { recursive: true });
    writeFileSync(join(aDir, "01-same.md"), FRESH_TICKET);
    const bDir = join(dir, ".scratch", "feature-b", "issues");
    mkdirSync(bDir, { recursive: true });
    writeFileSync(join(bDir, "01-same.md"), FRESH_TICKET);

    const result = runL3sf({}, "tick", "01", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "AMBIGUOUS_TICKET");
    assert.match(parsed.message, /feature-a, feature-b/);
  } finally {
    cleanup();
  }
});

test("tick: no NN exits 1 with TICKET_NOT_SPECIFIED", () => {
  const result = runL3sf({}, "tick");
  assert.equal(result.status, 1);
  const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
  assert.equal(parsed.refusalCode, "TICKET_NOT_SPECIFIED");
});

// ---- AC-T09 / AC-T10 ----
test("tick: --max-wallclock=1ms trips TICKET_TIMEOUT and writes no transition event", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(
      dir,
      "engine-inversion",
      "01",
      "tick-verb",
      FRESH_TICKET,
    );
    // Use the real worker path but with a 1ms wallclock; the dispatch
    // cannot complete in 1ms so the verb must surface TICKET_TIMEOUT.
    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: writeCannedEnvelope(dir, triageAcceptEnvelope()),
      },
      "tick",
      "01",
      "--feature=engine-inversion",
      "--max-wallclock=1ms",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1, "timeout must exit 1");
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_TIMEOUT");
    // The dispatch was abandoned; the audit log may or may not carry an
    // event depending on how far the dispatch got. The important contract
    // is that the verb did not apply a transition.
    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: needs-triage/m, "status must not have advanced");
  } finally {
    cleanup();
  }
});

// ---- AC-T12 ----
test("tick: dispatch rejection surfaces DISPATCH_REJECTED on stderr", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "engine-inversion",
      "01",
      "tick-verb",
      `Status: ready-to-spec\n\n# 01\n\n## Audit\n`,
    );
    // Refine envelope with empty evidence_refs — the orchestrator refuses
    // T06 with DISPATCH_REJECTED when the transition requires evidence.
    // The envelope declares a canonical spec location (sha, no inline
    // content) so the verb's file-side spec-claim check (Bug 04) steps
    // aside: this test is about the decision procedure's evidence
    // requirement, not that check, and a declared location legitimately
    // owns a file the engine does not write locally.
    const refine = {
      operation_id: "op-tick-refine-1",
      ticket_id: ".scratch/engine-inversion/issues/01-tick-verb.md",
      agent: "l3sf-refine",
      status: "succeeded",
      proposed_state: "spec-awaiting-human",
      current_state_observed: "ready-to-spec",
      reason: "refine with no evidence_refs triggers DISPATCH_REJECTED",
      output_artifacts: [
        {
          artifact_id: "artifact-spec-canonical",
          type: "specification",
          uri: "file:///unreachable/artifact-spec-canonical",
          content_sha256: "a".repeat(64),
          created_at: "2026-09-18T12:00:00Z",
        },
      ],
      evidence_refs: [],
      warnings: [],
      errors: [],
      created_at: "2026-09-18T12:00:00Z",
      kind: "refine",
      refine_analysis: {
        spec_path: ".scratch/engine-inversion/spec.md",
        spec_version: "1.0.0",
        acceptance_criteria_version: "1.0.0",
        elements: [],
      },
    };
    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: writeCannedEnvelope(dir, refine),
      },
      "tick",
      "01",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1, "rejection must surface as exit 1");
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "DISPATCH_REJECTED");
  } finally {
    cleanup();
  }
});

// ---- AC-T14 (Policy: auto-approve spec) ----
test("tick: a Policy:-flagged ticket at spec-awaiting-human still routes to the gate branch (auto-fire is the gate verb's concern, not tick's)", () => {
  // The tick verb does not itself auto-fire T08/T26; that's a
  // state-machine concern handled by dispatchUnderLock's policy guard on
  // a hand-driven `l3sf answer-gate --decision=approve_refinement` call.
  // tick is a thin wrapper; the spec-awaiting-human state still routes
  // to the --on-gate branch regardless of Policy. The integration test
  // for auto-fire lives in tests/policy-guard.test.ts. Here we just
  // confirm tick honours the gate classification on a Policy-flagged
  // ticket and preserves the body unchanged.
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(
      dir,
      "engine-inversion",
      "01",
      "tick-verb",
      `Status: spec-awaiting-human
Policy:
  auto_merge: false
  auto_approve_spec: true

# 01

## Audit
`,
    );
    const result = runL3sf(
      {},
      "tick",
      "01",
      "--feature=engine-inversion",
      "--on-gate=report",
      `--cwd=${dir}`,
    );
    // tick's gate branch fires (no dispatch), so the verb exits 0 with
    // the gate hint. The Policy: field is preserved on disk for the
    // hand-driven answer-gate call.
    assert.equal(result.status, 0);
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "awaiting_human_decision");
    assert.equal(summary.state, "spec-awaiting-human");
    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /auto_approve_spec: true/);
  } finally {
    cleanup();
  }
});

// ---- Lockfile cleanup ----
test("tick: the per-ticket .lock and .tmp are cleaned up after a successful dispatch", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(
      dir,
      "engine-inversion",
      "01",
      "tick-verb",
      FRESH_TICKET,
    );
    const envelopePath = writeCannedEnvelope(dir, triageAcceptEnvelope());
    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: envelopePath,
      },
      "tick",
      "01",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 0);
    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
    assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");
  } finally {
    cleanup();
  }
});
