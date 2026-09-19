// Replay-driven dispatch test (ticket 03 item 11). Drives `dsf dispatch <NN>`
// end-to-end against a fixture ticket at `needs-triage`, with a mock
// opencode binary that emits a canned triage envelope on stdout. Asserts:
//   1. the verb exits 0
//   2. the ticket's `Status:` line transitions from `needs-triage` to
//      `ready-to-spec`
//   3. the ticket's `## Audit` section gains exactly one `transition` event
//      (T02 — needs-triage -> ready-to-spec)
//   4. no `.tmp` or `.lock` residue is left on disk
//
// This is the single CLI-seam acceptance test for the dispatch verb in
// ticket 03. The full replay harness (multi-step envelopes, rejection
// cases, etc.) lands in ticket 05.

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

const PROJECT_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CLI_PATH = join(PROJECT_ROOT, "bin", "dsf.ts");
const DRIVER_PATH = join(PROJECT_ROOT, "tests", "engine", "replay-driver.mjs");
const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsf-replay-"));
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

function writeCannedEnvelope(
  dir: string,
  envelope: object,
): string {
  const path = join(dir, "canned-envelope.json");
  writeFileSync(path, JSON.stringify(envelope));
  return path;
}

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runDsf(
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

// The canned Triage envelope the mock binary emits. Mirrors the schema
// `lib/engine/envelope.ts` enforces — the dispatch primitive parses it via
// `extractEnvelope()` (last `<agent_result>` block wins) and the 13-step
// procedure's `decide()` accepts it as a T02 transition.
function triageAcceptEnvelope(): object {
  return {
    operation_id: "op-replay-triage-1",
    ticket_id: ".scratch/engine-inversion/issues/03-dispatch-verb-triage-only.md",
    agent: "dsf-triage",
    status: "succeeded",
    proposed_state: "ready-to-spec",
    current_state_observed: "needs-triage",
    reason: "valid request: dispatch verb slice, in scope, ready to specify",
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
        similarity_reason: "no similar ticket covers this end-to-end dispatch slice",
        recommended_action: "continue_investigation",
      },
    },
  };
}

const FRESH_TICKET_CONTENT = `Status: needs-triage

# 03: dispatch-verb-triage-only

Implement the first end-to-end mutating verb: \`dsf dispatch <NN>\` for triage.

## Audit
`;

test("replay: dsf dispatch <NN> transitions a fixture ticket at needs-triage to ready-to-spec", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(
      dir,
      "engine-inversion",
      "03",
      "dispatch-verb-triage-only",
      FRESH_TICKET_CONTENT,
    );
    const envelopePath = writeCannedEnvelope(
      dir,
      triageAcceptEnvelope(),
    );

    const result = runDsf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        DSF_REPLAY_ENVELOPE: envelopePath,
      },
      "dispatch",
      "03",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );

    assert.equal(
      result.status,
      0,
      `expected exit 0 on a successful transition; got ${result.status}\n` +
        `stderr: ${result.stderr}\nstdout: ${result.stdout}`,
    );

    // Stdout carries the transition summary as a single JSON line so a
    // shell pipeline can pipe it through `jq` without parsing prose.
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "transition");
    assert.equal(summary.transition_id, "T02");
    assert.equal(summary.from_state, "needs-triage");
    assert.equal(summary.to_state, "ready-to-spec");

    // The ticket file on disk now reads `ready-to-spec` and carries exactly
    // one `transition` event under `## Audit`.
    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: ready-to-spec/m);
    const auditSection = after.split(/^##\s+Audit\s*$/m)[1] ?? "";
    const events = auditSection
      .split(/\r?\n/)
      .map((l: string) => l.trim())
      .filter((l: string) => l.length > 0)
      .map((l: string) => JSON.parse(l));
    assert.equal(events.length, 1, `expected 1 audit event; got ${events.length}`);
    assert.equal(events[0].event_type, "transition");
    assert.equal(events[0].transition_id, "T02");
    assert.equal(events[0].from_state, "needs-triage");
    assert.equal(events[0].to_state, "ready-to-spec");
    assert.equal(events[0].actor_type, "agent");
    assert.equal(events[0].actor_id, "dsf-triage");

    // No residue from the atomic-write path or the per-ticket flock.
    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
    assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");
  } finally {
    cleanup();
  }
});

test("replay: dispatch against a missing ticket exits 1 with TICKET_NOT_FOUND", () => {
  const dir = makeTempDir();
  try {
    const envelopePath = writeCannedEnvelope(
      dir,
      triageAcceptEnvelope(),
    );
    const result = runDsf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        DSF_REPLAY_ENVELOPE: envelopePath,
      },
      "dispatch",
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

test("replay: dispatch against a ticket not in needs-triage exits 1 with TICKET_NOT_DISPATCHABLE", () => {
  const dir = makeTempDir();
  try {
    writeTicket(
      dir,
      "engine-inversion",
      "03",
      "dispatch-verb-triage-only",
      `Status: ready-to-spec\n\n# 03\n\n## Audit\n`,
    );
    const envelopePath = writeCannedEnvelope(
      dir,
      triageAcceptEnvelope(),
    );
    const result = runDsf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        DSF_REPLAY_ENVELOPE: envelopePath,
      },
      "dispatch",
      "03",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_NOT_DISPATCHABLE");
    assert.match(parsed.message, /ready-to-spec/);
  } finally {
    cleanup();
  }
});

test("replay: dispatch with a rejected envelope appends a rejection event and exits 1", () => {
  const dir = makeTempDir();
  try {
    const ticketPath = writeTicket(
      dir,
      "engine-inversion",
      "03",
      "dispatch-verb-triage-only",
      FRESH_TICKET_CONTENT,
    );
    // The 13-step procedure refuses this envelope: it proposes
    // `done` from `needs-triage`, which is not a legal Phase 1 transition.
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
      "dispatch",
      "03",
      "--feature=engine-inversion",
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 1, "a rejection must exit 1");
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "DISPATCH_REJECTED");
    assert.match(parsed.message, /not a legal Phase 1 transition/);

    // The ticket is parked at needs-triage (no Status change) and the
    // ## Audit section has one rejection event whose reason matches stderr.
    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: needs-triage/m);
    const auditSection = after.split(/^##\s+Audit\s*$/m)[1] ?? "";
    const events = auditSection
      .split(/\r?\n/)
      .map((l: string) => l.trim())
      .filter((l: string) => l.length > 0)
      .map((l: string) => JSON.parse(l));
    assert.equal(events.length, 1);
    assert.equal(events[0].event_type, "rejection");
    assert.equal(events[0].from_state, "needs-triage");
    assert.equal(events[0].to_state, "needs-triage");
    assert.equal(events[0].actor_type, "agent");
    assert.equal(events[0].actor_id, "dsf-triage");

    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
    assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");
  } finally {
    cleanup();
  }
});