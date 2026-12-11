// Shared CLI-driver harness for the replay harness (ticket 05). Both the
// engine-level replay test (`tests/engine/replay.test.ts`) and the end-to-end
// smoke (`tests/smoke/full-workflow-smoke.test.ts`) drive a scratch worktree
// through `tsx bin/l3sf.ts` with OPENCODE_BIN -> replay-driver.mjs and
// REPLAY_SCRIPT -> a copy of `tests/smoke/canned-envelopes/happy-path.json`, so
// every Sub-agent dispatch and both human-gate answers run through the real CLI
// seam (spec ID #21 decision 21; ticket 05 items 2, 5, 6).
//
// The driver is the only part of the harness that reads the script: it emits
// the next non-human_gate envelope per `l3sf dispatch` (the gates are answered
// by `l3sf answer-gate`, which never spawns a worker). The merge envelope (the
// final entry) cannot be fully static — it must pin the merge approval artifact
// that `l3sf answer-gate` generates at runtime (T28 resolves the audit's T26
// evidence) — so the harness patches that one id from the ticket's audit before
// the final dispatch, exactly as a real Merge Sub-agent would observe it.
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseTicketContent, type ParsedTicket } from "../../lib/ticket-file.ts";

export const PROJECT_ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const DRIVER_PATH = join(PROJECT_ROOT, "tests", "engine", "replay-driver.mjs");
export const HAPPY_PATH_SCRIPT = join(
  PROJECT_ROOT,
  "tests",
  "smoke",
  "canned-envelopes",
  "happy-path.json",
);
export const TSX_BIN = join(PROJECT_ROOT, "node_modules", ".bin", "tsx");
export const CLI_PATH = join(PROJECT_ROOT, "bin", "l3sf.ts");

// The single ticket every replica drives, and the ground truth the whole
// chain must agree on (the committed fixture `tests/smoke/canned-envelopes/happy-path.json`).
export const TICKET_ID = ".scratch/l3sf-v0/issues/01-hello-world.md";
export const TICKET_SLUG = "01-hello-world";
export const TICKET_NN = "01";
export const FEATURE = "l3sf-v0";
export const SPEC_VERSION = "1.0.0";
export const AC_VERSION = "1.1.0";
export const IMPLEMENT_COMMIT = "abc1234";

export const FRESH_TICKET_CONTENT = `Status: needs-triage

# ${TICKET_SLUG}: Add a greeting endpoint

Return a canned greeting from GET /greeting so users have a hello-world
endpoint to call.

## Audit
`;

const tempDirs: string[] = [];

export function makeTempWorktree(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-replay-"));
  tempDirs.push(dir);
  return dir;
}

export function cleanupTempWorktrees(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The ticket exactly as the Orchestrator creates one on a user request: a
// `Status: needs-triage` line, the request body, and an empty `## Audit`.
export function seedFreshTicket(dir: string): string {
  const ticketPath = join(dir, ...TICKET_ID.split("/"));
  mkdirSync(join(dir, ...TICKET_ID.split("/").slice(0, -1)), { recursive: true });
  writeFileSync(ticketPath, FRESH_TICKET_CONTENT, "utf8");
  return ticketPath;
}

// Seeds the ticket directly at a given state with an empty audit (used to park
// a ticket at a human-gate state for the cannot-bypass assertions).
export function seedTicketAt(dir: string, status: string): string {
  const ticketPath = join(dir, ...TICKET_ID.split("/"));
  mkdirSync(join(dir, ...TICKET_ID.split("/").slice(0, -1)), { recursive: true });
  const body =
    status === "needs-triage"
      ? FRESH_TICKET_CONTENT
      : `Status: ${status}\n\n# ${TICKET_SLUG}: parked at ${status}\n\n## Audit\n`;
  writeFileSync(ticketPath, body, "utf8");
  return ticketPath;
}

// Copies the canonical replay script into the worktree so each replica owns
// its `<script>.state` cursor (the driver never mutates a shared fixture).
export function copyReplayScript(dir: string): string {
  const scriptPath = join(dir, "happy-path.json");
  cpSync(HAPPY_PATH_SCRIPT, scriptPath);
  return scriptPath;
}

export function replayEnv(scriptPath: string): Record<string, string> {
  return { OPENCODE_BIN: DRIVER_PATH, REPLAY_SCRIPT: scriptPath };
}

export interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export function runL3sf(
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

interface TransitionSummary {
  kind: string;
  transition_id: string;
  from_state: string;
  to_state: string;
}

function assertApplied(
  result: CliResult,
  expectTransitionId: string,
): TransitionSummary {
  assert.equal(
    result.status,
    0,
    `expected exit 0 on '${expectTransitionId}'; got ${result.status}\n` +
      `stderr: ${result.stderr}\nstdout: ${result.stdout}`,
  );
  const summary = JSON.parse(result.stdout.trim()) as TransitionSummary;
  assert.equal(summary.kind, "transition");
  assert.equal(summary.transition_id, expectTransitionId);
  return summary;
}

// Run one `l3sf dispatch` step and assert the exact transition that is applied.
export function dispatchStep(args: {
  dir: string;
  script: string;
  expectTransitionId: string;
  expectFrom: string;
  expectTo: string;
}): CliResult {
  const result = runL3sf(
    replayEnv(args.script),
    "dispatch",
    TICKET_NN,
    "--feature=" + FEATURE,
    "--cwd=" + args.dir,
  );
  const summary = assertApplied(result, args.expectTransitionId);
  assert.equal(summary.from_state, args.expectFrom);
  assert.equal(summary.to_state, args.expectTo);
  return result;
}

// Run one `l3sf answer-gate` step and assert the exact transition that is
// applied. Spec-gate decisions (T08) pass the recorded spec/ac versions; the
// await-human decisions (T26) carry none.
export function answerGateStep(args: {
  dir: string;
  decision: string;
  expectTransitionId: string;
  specVersion?: string;
  acVersion?: string;
}): CliResult {
  const flags: string[] = [
    "answer-gate",
    TICKET_NN,
    "--feature=" + FEATURE,
    `--decision=${args.decision}`,
    "--cwd=" + args.dir,
  ];
  if (args.specVersion !== undefined) flags.push(`--spec-version=${args.specVersion}`);
  if (args.acVersion !== undefined) {
    flags.push(`--acceptance-criteria-version=${args.acVersion}`);
  }
  const result = runL3sf({}, ...flags);
  assertApplied(result, args.expectTransitionId);
  return result;
}

export function readTicketIn(dir: string): ParsedTicket {
  const ticketPath = join(dir, ...TICKET_ID.split("/"));
  return parseTicketContent(ticketPath, readFileSync(ticketPath, "utf8"));
}

// Pins the merge envelope's `human_approval_id` to the approval artifact the
// T26 gate actually recorded (generated at answer-gate runtime). Reads the
// ticket audit, mutates the temp script copy's final entry, and writes it back.
export function patchMergeApprovalFromAudit(dir: string, scriptPath: string): void {
  const ticket = readTicketIn(dir);
  const t26 = [...ticket.auditEvents].reverse().find((e) => e.transition_id === "T26");
  assert.ok(t26 !== undefined, "the audit must contain a T26 merge approval event");
  const approvalId = t26.evidence_refs[0]?.artifact_id;
  assert.ok(
    typeof approvalId === "string" && approvalId.length > 0,
    "T26 must reference the approval artifact it recorded",
  );
  const script = JSON.parse(readFileSync(scriptPath, "utf8")) as unknown[];
  const merge = script[script.length - 1] as Record<string, unknown>;
  assert.equal(
    merge["kind"],
    "merge",
    "the final script entry must be the merge envelope (the harness patches its approval id)",
  );
  const mergeAnalysis = merge["merge_analysis"] as Record<string, unknown>;
  const mergeRecord = mergeAnalysis["merge_record"] as Record<string, unknown>;
  mergeRecord["human_approval_id"] = approvalId;
  writeFileSync(scriptPath, JSON.stringify(script));
}

// Runs the canned happy path end to end against a seeded worktree: six
// Sub-agent dispatches (`l3sf dispatch`) interleaved with the two human-gate
// answers (`l3sf answer-gate`), patching the T26 approval id into the merge
// envelope immediately before the final dispatch. Returns the final `done`
// ticket for the caller's own assertions. Shared by the replay test and the
// smoke so the nine-step walk itself lives in exactly one place.
export function runHappyPath(dir: string, script: string): ParsedTicket {
  dispatchStep({
    dir,
    script,
    expectTransitionId: "T02",
    expectFrom: "needs-triage",
    expectTo: "ready-to-spec",
  });
  dispatchStep({
    dir,
    script,
    expectTransitionId: "T06",
    expectFrom: "ready-to-spec",
    expectTo: "spec-awaiting-human",
  });
  answerGateStep({
    dir,
    decision: "approve_refinement",
    expectTransitionId: "T08",
    specVersion: SPEC_VERSION,
    acVersion: AC_VERSION,
  });
  dispatchStep({
    dir,
    script,
    expectTransitionId: "T11",
    expectFrom: "ready-to-implement",
    expectTo: "ready-for-ci",
  });
  dispatchStep({
    dir,
    script,
    expectTransitionId: "T13",
    expectFrom: "ready-for-ci",
    expectTo: "ready-for-review",
  });
  dispatchStep({
    dir,
    script,
    expectTransitionId: "T18",
    expectFrom: "ready-for-review",
    expectTo: "ready-for-verify",
  });
  dispatchStep({
    dir,
    script,
    expectTransitionId: "T20",
    expectFrom: "ready-for-verify",
    expectTo: "awaiting-human-decision",
  });
  answerGateStep({
    dir,
    decision: "ship",
    expectTransitionId: "T26",
  });
  patchMergeApprovalFromAudit(dir, script);
  dispatchStep({
    dir,
    script,
    expectTransitionId: "T28",
    expectFrom: "ready-to-merge",
    expectTo: "done",
  });
  return readTicketIn(dir);
}

export function assertNoWorkflowResidue(dir: string): void {
  const ticketPath = join(dir, ...TICKET_ID.split("/"));
  assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
  assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");
}