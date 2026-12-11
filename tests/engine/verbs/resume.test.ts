// CLI-driven tests for `l3sf resume <NN> [--feature=<slug>]` (ticket 04). The
// verb inspects a ticket's current state and routes to whatever is pending:
// a Sub-agent dispatch (delegated to the `dispatch` verb handler), a
// human-gate answer (a printed hint + exit 1), or a refusal when nothing is
// resumable. These tests drive the real `bin/l3sf.ts` binary with a mock
// opencode binary (the replay driver) so the dispatch-delegation path is
// exercised end-to-end without an LLM:
//   1. needs-triage resumes by dispatching the Triage Sub-agent (T02)
//   2. spec-awaiting-human resumes by printing the answer-gate hint and
//      exiting 1 (AWAITING_HUMAN_DECISION)
//   3. done refuses with TICKET_TERMINAL
//   4. a mid-workflow state with no next verb refuses with
//      TICKET_NOT_RESUMABLE
//   5. missing/ambiguous ticket refuses with TICKET_NOT_FOUND /
//      AMBIGUOUS_TICKET
//   6. no NN refuses with TICKET_NOT_SPECIFIED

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
  const dir = mkdtempSync(join(tmpdir(), "l3sf-resume-"));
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

function triageAcceptEnvelope(): object {
  return {
    operation_id: "op-replay-triage-1",
    ticket_id: ".scratch/engine-inversion/issues/03-dispatch-verb-triage-only.md",
    agent: "l3sf-triage",
    status: "succeeded",
    proposed_state: "ready-to-spec",
    current_state_observed: "needs-triage",
    reason: "valid request: resume-driven triage dispatch, in scope",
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

const FRESH_TICKET_CONTENT = `Status: needs-triage

# 04: resume-verb

A ticket primed for the Triage dispatch.

## Audit
`;

function auditEvents(content: string): any[] {
  const section = content.split(/^##\s+Audit\s*$/m)[1] ?? "";
  return section
    .split(/\r?\n/)
    .map((l: string) => l.trim())
    .filter((l: string) => l.length > 0)
    .map((l: string) => JSON.parse(l));
}

test("resume: needs-triage resumes by dispatching the Triage Sub-agent (T02)", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(
      dir,
      "engine-inversion",
      "04",
      "resume-verb",
      FRESH_TICKET_CONTENT,
    );
    const envelopePath = writeCannedEnvelope(dir, triageAcceptEnvelope());

    const result = runL3sf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        L3SF_REPLAY_ENVELOPE: envelopePath,
      },
      "resume",
      "04",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );

    assert.equal(
      result.status,
      0,
      `expected exit 0 (delegated Triage dispatch succeeded); got ${result.status}\n` +
        `stderr: ${result.stderr}\nstdout: ${result.stdout}`,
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
    assert.equal(events[0].event_type, "transition");
    assert.equal(events[0].transition_id, "T02");

    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
    assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");
  } finally {
    cleanup();
  }
});

test("resume: spec-awaiting-human prints the answer-gate hint and exits 1", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "engine-inversion",
      "04",
      "resume-verb",
      `Status: spec-awaiting-human\n\n# 04\n\n## Audit\n`,
    );
    const result = runL3sf(
      {},
      "resume",
      "04",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 1, "a human-gate ticket cannot resume without a decision");
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "awaiting_human_decision");
    assert.equal(summary.state, "spec-awaiting-human");
    assert.match(summary.next_command, /l3sf answer-gate 04 --decision=<decision>/);
  } finally {
    cleanup();
  }
});

test("resume: done refuses with TICKET_TERMINAL", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "engine-inversion",
      "04",
      "resume-verb",
      `Status: done\n\n# 04\n\n## Audit\n`,
    );
    const result = runL3sf({}, "resume", "04", "--feature=engine-inversion", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_TERMINAL");
    assert.match(parsed.message, /done/);
  } finally {
    cleanup();
  }
});

test("resume: a mid-workflow state with no next verb refuses with TICKET_NOT_RESUMABLE", () => {
  const dir = makeTempDir();
  try {
    // `needs-info` has no dispatchable role in current scope (only needs-triage
    // dispatches today) and is not a human-gate state.
    writeTicket(
      dir,
      "engine-inversion",
      "04",
      "resume-verb",
      `Status: needs-info\n\n# 04\n\n## Audit\n`,
    );
    const result = runL3sf({}, "resume", "04", "--feature=engine-inversion", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_NOT_RESUMABLE");
    assert.match(parsed.message, /needs-info/);
  } finally {
    cleanup();
  }
});

test("resume: a missing ticket exits 1 with TICKET_NOT_FOUND", () => {
  const dir = makeTempDir();
  try {
    const result = runL3sf({}, "resume", "99", "--feature=engine-inversion", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_NOT_FOUND");
  } finally {
    cleanup();
  }
});

test("resume: no NN exits 1 with TICKET_NOT_SPECIFIED", () => {
  const result = runL3sf({}, "resume");
  assert.equal(result.status, 1);
  const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
  assert.equal(parsed.refusalCode, "TICKET_NOT_SPECIFIED");
});

test("resume: ambiguous NN across features exits 1 with AMBIGUOUS_TICKET", () => {
  const dir = makeTempDir();
  try {
    const aDir = join(dir, ".scratch", "feature-a", "issues");
    mkdirSync(aDir, { recursive: true });
    writeFileSync(join(aDir, "04-same-slug.md"), `Status: needs-triage\n\n# 04\n\n## Audit\n`);
    const bDir = join(dir, ".scratch", "feature-b", "issues");
    mkdirSync(bDir, { recursive: true });
    writeFileSync(join(bDir, "04-same-slug.md"), `Status: needs-triage\n\n# 04\n\n## Audit\n`);

    const result = runL3sf({}, "resume", "04", `--cwd=${dir}`);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "AMBIGUOUS_TICKET");
    assert.match(parsed.message, /feature-a, feature-b/);
  } finally {
    cleanup();
  }
});