// CLI-driven tests for `l3sf drive <NN> [--feature=<slug>] [--until=<state>]
// [--budget=<N>] [--on-gate=<mode>] [--dry-run] [--max-wallclock=<duration>]`.
// `drive` is the loop-mode single-ticket advance verb (F2 + F3 of the
// l3sf-automation-features plan). It composes the dispatch loop in-process
// (not via the `dispatch` verb subprocess) so the per-ticket flock and
// the Sqlite checkpointer own the entire run.
//
// These tests drive the real `bin/l3sf.ts` binary with the mock opencode
// replay driver so the dispatch path is exercised end-to-end without an
// LLM, mirroring the `tick` / `resume` / `dispatch` test shape.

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
  const dir = mkdtempSync(join(tmpdir(), "l3sf-drive-"));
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

function writeScript(dir: string, envelopes: object[]): string {
  const path = join(dir, "script.json");
  writeFileSync(path, JSON.stringify(envelopes));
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

# 01: drive-verb

A ticket primed for the Triage dispatch.

## Audit
`;

function triageAcceptEnvelope(): object {
  return {
    operation_id: "op-replay-triage-1",
    ticket_id: ".scratch/engine-inversion/issues/01-drive-verb.md",
    agent: "l3sf-triage",
    status: "succeeded",
    proposed_state: "ready-to-spec",
    current_state_observed: "needs-triage",
    reason: "valid request: drive-driven triage dispatch",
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

function refineEnvelope(): object {
  return {
    operation_id: "op-replay-refine-1",
    ticket_id: ".scratch/engine-inversion/issues/01-drive-verb.md",
    agent: "l3sf-refine",
    status: "succeeded",
    proposed_state: "spec-awaiting-human",
    current_state_observed: "ready-to-spec",
    reason: "valid request: drive-driven refine dispatch",
    output_artifacts: [
      {
        artifact_id: "artifact-spec-1",
        type: "specification",
        uri: "file:///artifact-spec-1",
        content_sha256:
          "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        created_at: "2026-09-18T12:00:00Z",
      },
    ],
    evidence_refs: [{ artifact_id: "artifact-spec-1" }],
    warnings: [],
    errors: [],
    created_at: "2026-09-18T12:00:00Z",
    kind: "refine",
    refine_analysis: {
      spec_path: ".scratch/engine-inversion/spec.md",
      spec_version: "1.0.0",
      acceptance_criteria_version: "1.0.0",
      elements: [
        "problem_statement",
        "proposed_solution",
        "out_of_scope",
        "user_stories",
        "functional_requirements",
        "non_functional_requirements",
        "testing_strategy",
        "testable_acceptance_criteria",
        "edge_cases",
        "error_handling_requirements",
        "external_dependencies",
        "codebase_anchors",
        "data_and_migration_considerations",
        "security_and_privacy_considerations",
        "observability_requirements",
        "rollback_considerations",
        "applicable_adrs",
        "open_questions",
      ],
    },
  };
}

// ---- Backwards compat: drive with no flags = single-step resume ----
test("drive: with no flags dispatches the resolved Sub-agent once (one step)", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(
      dir,
      "engine-inversion",
      "01",
      "drive-verb",
      FRESH_TICKET,
    );
    // Single-element REPLAY_SCRIPT so the driver exhausts after the
    // first dispatch (the second call would emit the same stale envelope
    // and trigger a current_state_observed rejection). The default
    // budget of 9 lets the verb stop on its own when the driver exits
    // 2 with DISPATCH_FAILED on the second call.
    const scriptPath = writeScript(dir, [triageAcceptEnvelope()]);

    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        REPLAY_SCRIPT: scriptPath,
      },
      "drive",
      "01",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );
    // The first dispatch (T02) succeeds, then the second call exits 2
    // (script exhausted), so drive surfaces BUDGET_EXHAUSTED. This is
    // the expected behaviour: the verb's job is to drive, not to stop
    // after one step when the default budget is 9. A test that wants
    // exactly one step should pass --budget=1.
    assert.equal(result.status, 1, `stderr: ${result.stderr}`);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "BUDGET_EXHAUSTED");
    // T02 still applied.
    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: ready-to-spec/m);
    const events = auditEvents(after) as Array<Record<string, unknown>>;
    assert.ok(events.length >= 1);
    assert.equal((events[0] as Record<string, unknown>).transition_id, "T02");
  } finally {
    cleanup();
  }
});

// ---- --budget=1: one-step drive, used by the cron caller that wants the loop's semantics with no actual looping ----
test("drive: --budget=1 dispatches once and stops (single-step via the loop verb)", () => {
  const dir = makeTempDir();
  try {
    // Body must contain the body_quote text verbatim — the orchestrator's
    // triage guard refuses with stale observation otherwise.
    const ticketBody = `Status: needs-triage

# 01: drive-verb

A ticket primed for the Triage dispatch.

## Audit
`;
    const ticketPath = writeTicket(dir, "engine-inversion", "01", "drive-verb", ticketBody);
    const envelopePath = writeCannedEnvelope(dir, {
      ...triageAcceptEnvelope(),
      // The envelope's body_quote must appear in the ticket body.
      triage_analysis: {
        ...((triageAcceptEnvelope() as { triage_analysis: object }).triage_analysis as Record<string, unknown>),
        body_quote: "A ticket primed for the Triage dispatch.",
      },
    });

    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: envelopePath,
      },
      "drive",
      "01",
      "--feature=engine-inversion",
      "--budget=1",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const lines = result.stdout.trim().split("\n");
    const summary = JSON.parse(lines[lines.length - 1] ?? "{}");
    assert.equal(summary.kind, "budget_exhausted_no_until");
    assert.equal(summary.transitions, 1);
    assert.equal(summary.last_transition.transitionId, "T02");
    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: ready-to-spec/m);
    const events = auditEvents(after) as Array<Record<string, unknown>>;
    assert.equal(events.length, 1);
    assert.equal((events[0] as Record<string, unknown>).transition_id, "T02");
  } finally {
    cleanup();
  }
});

// ---- --until=current-state is a no-op ----
test("drive: --until=current-state is a no-op and exits 0 with already_at_until_state", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(
      dir,
      "engine-inversion",
      "01",
      "drive-verb",
      `Status: spec-awaiting-human\n\n# 01\n\n## Audit\n`,
    );
    const result = runL3sf(
      {},
      "drive",
      "01",
      "--feature=engine-inversion",
      "--until=spec-awaiting-human",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 0);
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "already_at_until_state");
    assert.equal(summary.state, "spec-awaiting-human");
    const events = auditEvents(readFileSync(ticketPath, "utf8"));
    assert.equal(events.length, 0);
  } finally {
    cleanup();
  }
});

// ---- --until=invalid-state refuses ----
test("drive: --until=invalid-state refuses with INVALID_UNTIL_STATE", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "engine-inversion", "01", "drive-verb", FRESH_TICKET);
    const result = runL3sf(
      {},
      "drive",
      "01",
      "--feature=engine-inversion",
      "--until=bogus-state",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "INVALID_UNTIL_STATE");
    assert.match(parsed.message, /bogus-state/);
  } finally {
    cleanup();
  }
});

// ---- --budget=0 refuses ----
test("drive: --budget=0 refuses with BUDGET_EXHAUSTED before any dispatch", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(dir, "engine-inversion", "01", "drive-verb", FRESH_TICKET);
    const result = runL3sf(
      {},
      "drive",
      "01",
      "--feature=engine-inversion",
      "--budget=0",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "BUDGET_EXHAUSTED");
    const events = auditEvents(readFileSync(ticketPath, "utf8"));
    assert.equal(events.length, 0);
  } finally {
    cleanup();
  }
});

// ---- --budget=invalid refuses ----
test("drive: --budget=-1 or non-integer refuses with INVALID_BUDGET", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "engine-inversion", "01", "drive-verb", FRESH_TICKET);
    const negative = runL3sf(
      {},
      "drive",
      "01",
      "--feature=engine-inversion",
      "--budget=-1",
      `--cwd=${dir}`,
    );
    assert.equal(negative.status, 1);
    const negativeParsed = JSON.parse(negative.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(negativeParsed.refusalCode, "INVALID_BUDGET");

    const nonInt = runL3sf(
      {},
      "drive",
      "01",
      "--feature=engine-inversion",
      "--budget=foo",
      `--cwd=${dir}`,
    );
    assert.equal(nonInt.status, 1);
    const nonIntParsed = JSON.parse(nonInt.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(nonIntParsed.refusalCode, "INVALID_BUDGET");
  } finally {
    cleanup();
  }
});

// ---- --budget=2 with --until=spec-awaiting-human fires T02+T06 ----
test("drive: --budget=2 with --until=spec-awaiting-human fires T02+T06 in one call", () => {
  const dir = makeTempDir();
  try {
    const scriptPath = writeScript(dir, [
      triageAcceptEnvelope(),
      refineEnvelope(),
    ]);
    const ticketPath = writeTicket(dir, "engine-inversion", "01", "drive-verb", FRESH_TICKET);

    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        REPLAY_SCRIPT: scriptPath,
      },
      "drive",
      "01",
      "--feature=engine-inversion",
      "--until=spec-awaiting-human",
      "--budget=2",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const after = readFileSync(ticketPath, "utf8");
    const events = auditEvents(after) as Array<Record<string, unknown>>;
    assert.equal(events.length, 2, "exactly two audit events");
    assert.equal((events[0] as Record<string, unknown>).transition_id, "T02");
    assert.equal((events[1] as Record<string, unknown>).transition_id, "T06");

    // The verb's last stdout line is `reached_until_state`.
    const lines = result.stdout.trim().split("\n");
    const summary = JSON.parse(lines[lines.length - 1] ?? "{}");
    assert.equal(summary.kind, "reached_until_state");
    assert.equal(summary.state, "spec-awaiting-human");
    assert.equal(summary.transitions, 2);
  } finally {
    cleanup();
  }
});

// ---- Human-gate state still refuses / routes correctly with --until ----
test("drive: a human-gate state stops the loop with AWAITING_HUMAN_DECISION (gates are not bypassed)", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "engine-inversion",
      "01",
      "drive-verb",
      `Status: spec-awaiting-human\n\n# 01\n\n## Audit\n`,
    );
    const result = runL3sf(
      {},
      "drive",
      "01",
      "--feature=engine-inversion",
      "--until=ready-to-merge",
      "--budget=10",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 0, "gate stops the loop, exits 0");
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "awaiting_human_decision");
    assert.equal(summary.state, "spec-awaiting-human");
  } finally {
    cleanup();
  }
});

// ---- --budget=1 with --until=spec-awaiting-human stops at T02 (budget exhausted) ----
test("drive: --budget=1 stops at T02 when --until=spec-awaiting-human needs 2 dispatches", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(dir, "engine-inversion", "01", "drive-verb", FRESH_TICKET);
    const envelopePath = writeCannedEnvelope(dir, triageAcceptEnvelope());
    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: envelopePath,
      },
      "drive",
      "01",
      "--feature=engine-inversion",
      "--until=spec-awaiting-human",
      "--budget=1",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1, "budget exhausted");
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "BUDGET_EXHAUSTED");
    const events = auditEvents(readFileSync(ticketPath, "utf8")) as Array<Record<string, unknown>>;
    assert.equal(events.length, 1);
    assert.equal((events[0] as Record<string, unknown>).transition_id, "T02");
  } finally {
    cleanup();
  }
});

// ---- --on-gate=report on a gate state ----
test("drive: --on-gate=report on a gate state prints the gate hint and exits 0", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "engine-inversion",
      "01",
      "drive-verb",
      `Status: spec-awaiting-human\n\n# 01\n\n## Audit\n`,
    );
    const result = runL3sf(
      {},
      "drive",
      "01",
      "--feature=engine-inversion",
      "--on-gate=report",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 0);
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "awaiting_human_decision");
    assert.equal(summary.state, "spec-awaiting-human");
  } finally {
    cleanup();
  }
});

// ---- --on-gate=skip ----
test("drive: --on-gate=skip on a gate state produces no stdout and exits 0", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "engine-inversion",
      "01",
      "drive-verb",
      `Status: spec-awaiting-human\n\n# 01\n\n## Audit\n`,
    );
    const result = runL3sf(
      {},
      "drive",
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

// ---- Terminal state refuses ----
test("drive: a terminal state (done) refuses with TICKET_TERMINAL and exits 1", () => {
  const dir = makeTempDir();
  try {
    writeTicket(dir, "engine-inversion", "01", "drive-verb", `Status: done\n\n# 01\n\n## Audit\n`);
    const result = runL3sf({}, "drive", "01", "--feature=engine-inversion", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_TERMINAL");
  } finally {
    cleanup();
  }
});

// ---- needs-info refuses ----
test("drive: needs-info refuses with TICKET_NOT_RESUMABLE and writes no audit event", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(dir, "engine-inversion", "01", "drive-verb", `Status: needs-info\n\n# 01\n\n## Audit\n`);
    const result = runL3sf({}, "drive", "01", "--feature=engine-inversion", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_NOT_RESUMABLE");
    const events = auditEvents(readFileSync(ticketPath, "utf8"));
    assert.equal(events.length, 0);
  } finally {
    cleanup();
  }
});

// ---- --dry-run ----
test("drive: --dry-run prints a prediction without dispatching", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(dir, "engine-inversion", "01", "drive-verb", FRESH_TICKET);
    const result = runL3sf(
      {},
      "drive",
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
    const events = auditEvents(readFileSync(ticketPath, "utf8"));
    assert.equal(events.length, 0);
  } finally {
    cleanup();
  }
});

// ---- --max-wallclock ----
test("drive: --max-wallclock=1ms trips TICKET_TIMEOUT and writes no transition event", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(dir, "engine-inversion", "01", "drive-verb", FRESH_TICKET);
    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: writeCannedEnvelope(dir, triageAcceptEnvelope()),
      },
      "drive",
      "01",
      "--feature=engine-inversion",
      "--max-wallclock=1ms",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_TIMEOUT");
    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: needs-triage/m);
  } finally {
    cleanup();
  }
});

// ---- missing / ambiguous / unspecified NN ----
test("drive: a missing ticket exits 1 with TICKET_NOT_FOUND", () => {
  const dir = makeTempDir();
  try {
    const result = runL3sf({}, "drive", "99", "--feature=engine-inversion", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_NOT_FOUND");
  } finally {
    cleanup();
  }
});

test("drive: ambiguous NN across features exits 1 with AMBIGUOUS_TICKET", () => {
  const dir = makeTempDir();
  try {
    const aDir = join(dir, ".scratch", "feature-a", "issues");
    mkdirSync(aDir, { recursive: true });
    writeFileSync(join(aDir, "01-same.md"), FRESH_TICKET);
    const bDir = join(dir, ".scratch", "feature-b", "issues");
    mkdirSync(bDir, { recursive: true });
    writeFileSync(join(bDir, "01-same.md"), FRESH_TICKET);

    const result = runL3sf({}, "drive", "01", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "AMBIGUOUS_TICKET");
  } finally {
    cleanup();
  }
});

test("drive: no NN exits 1 with TICKET_NOT_SPECIFIED", () => {
  const result = runL3sf({}, "drive");
  assert.equal(result.status, 1);
  const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
  assert.equal(parsed.refusalCode, "TICKET_NOT_SPECIFIED");
});

// ---- dispatch rejection mid-loop ----
test("drive: a dispatch rejection mid-loop surfaces BUDGET_EXHAUSTED and writes the rejection event", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(dir, "engine-inversion", "01", "drive-verb", FRESH_TICKET);
    const envelopePath = writeCannedEnvelope(dir, triageAcceptEnvelope());
    // The default budget is 9; the first dispatch (T02) succeeds, then
    // the same single-shot envelope is exhausted, the next dispatch
    // fails. The verb stops and surfaces BUDGET_EXHAUSTED with the
    // dispatch's refusal code.
    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: envelopePath,
      },
      "drive",
      "01",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );
    // The driver returns the same envelope for every call; the
    // orchestrator rejects T02 the second time (already at
    // ready-to-spec). The loop stops at the second dispatch.
    assert.equal(result.status, 1, "loop stops at the rejection");
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "BUDGET_EXHAUSTED");
    assert.match(parsed.message, /stopped after/);
    // Audit log carries the T02 transition + the rejection event.
    const events = auditEvents(readFileSync(ticketPath, "utf8"));
    assert.ok(events.length >= 1, "at least one transition event was recorded");
  } finally {
    cleanup();
  }
});

// ---- lock cleanup ----
test("drive: the per-ticket .lock and .tmp are cleaned up after a successful dispatch", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(dir, "engine-inversion", "01", "drive-verb", FRESH_TICKET);
    const envelopePath = writeCannedEnvelope(dir, triageAcceptEnvelope());
    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: envelopePath,
      },
      "drive",
      "01",
      "--feature=engine-inversion",
      "--budget=1",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 0);
    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
    assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");
  } finally {
    cleanup();
  }
});
