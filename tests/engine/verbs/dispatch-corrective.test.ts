// Ticket 10 (rerun bug 10) — terminal rejections print decision.reason, not
// the stale corrective audit-event reason.
//
// Observed in the qa-e2e-2026-10-16-full-rerun sweep: a dispatch whose
// Sub-agent returned an empty `proposed_state` twice (corrective budget
// exhausted) refused with `agent_result.proposed_state is null or empty:
// re-dispatching with corrective prompt` — the *original* corrective audit
// event's reason — even though the corrective re-dispatch had already run.
// The operator reads a promise of an automatic action past tense.
//
// Fix contract (upstream ticket 10):
//   - budget-exhausted rejection: refusal message + audit event carry
//     `corrective budget exhausted; …`
//   - plain rejection (no corrective round): refusal message equals the
//     decide reason on the first failure, byte-for-byte, as today.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dispatchUnderLock } from "../../../lib/engine/verbs/dispatch.ts";
import { DispatchError } from "../../../lib/engine/dispatch-error.ts";
import type { Envelope } from "../../../lib/engine/envelope.ts";

const FEATURE = "l3sf-dispatch-corrective";
const AGENT_DOCS_DIR = "docs/agents";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-dispatch-corrective-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

function seedRepo(dir: string): void {
  mkdirSync(join(dir, AGENT_DOCS_DIR), { recursive: true });
  writeFileSync(
    join(dir, AGENT_DOCS_DIR, "issue-tracker.md"),
    `# Issue tracker: Local Markdown\n`,
    "utf8",
  );
}

function seedNeedsTriageTicket(dir: string): string {
  const issuesDir = join(dir, ".scratch", FEATURE, "issues");
  mkdirSync(issuesDir, { recursive: true });
  const body = `Status: needs-triage

# 01: empty-proposed-state probe

Test body.

## Audit
`;
  const path = join(issuesDir, "01-empty-proposed-state-probe.md");
  writeFileSync(path, body, "utf8");
  return path;
}

function makeTriageEnvelope(overrides: Record<string, unknown>): Envelope {
  return {
    operation_id: "op-corrective",
    ticket_id: ".scratch/l3sf-dispatch-corrective/issues/01-empty-proposed-state-probe.md",
    agent: "l3sf-triage",
    status: "succeeded",
    proposed_state: "ready-to-spec",
    current_state_observed: "needs-triage",
    reason: "canned triage envelope",
    output_artifacts: [],
    evidence_refs: [],
    warnings: [],
    errors: [],
    created_at: "2026-10-17T00:00:00Z",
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
        similarity_reason: "no similar tickets",
        recommended_action: "continue_investigation",
      },
      body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
    },
    ...overrides,
  } as Envelope;
}

function genEvents(): () => string {
  let counter = 0;
  return () => `evt-test-${(counter += 1).toString().padStart(4, "0")}`;
}

test("ticket 10: budget-exhausted corrective round refuses with the real reason, not the stale promise", async () => {
  const dir = makeTempDir();
  try {
    seedRepo(dir);
    const ticketPath = seedNeedsTriageTicket(dir);

    let calls = 0;
    const override = async (): Promise<Envelope> => {
      calls += 1;
      // Both the initial dispatch and the corrective re-dispatch return
      // the same contract failure: proposed_state left empty.
      return makeTriageEnvelope({ proposed_state: "" });
    };

    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: override,
    });

    assert.equal(calls, 2, "initial dispatch + one corrective re-dispatch");
    assert.equal(outcome.kind, "refused");
    if (outcome.kind !== "refused") return;
    assert.match(
      outcome.message,
      /corrective budget exhausted/,
      `refusal message must name the exhausted budget; got: ${outcome.message}`,
    );
    assert.doesNotMatch(
      outcome.message,
      /re-dispatching with corrective prompt/,
      "the stale corrective promise must not reach the operator",
    );

    const onDisk = readFileSync(ticketPath, "utf8");
    assert.match(
      onDisk,
      /corrective budget exhausted/,
      "the written audit event must carry the exhausted-budget reason",
    );
    assert.equal(readFileSync(ticketPath, "utf8").includes("Status: needs-triage"), true);
  } finally {
    cleanup();
  }
});

test("ticket 10: a plain rejection (no corrective round) prints the decide reason unchanged", async () => {
  const dir = makeTempDir();
  try {
    seedRepo(dir);
    const ticketPath = seedNeedsTriageTicket(dir);

    let calls = 0;
    const override = async (): Promise<Envelope> => {
      calls += 1;
      return makeTriageEnvelope({ proposed_state: "not-a-state" });
    };

    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: override,
    });

    assert.equal(calls, 1, "no corrective re-dispatch for a hard rejection");
    assert.equal(outcome.kind, "refused");
    if (outcome.kind !== "refused") return;
    assert.match(outcome.message, /not a valid ticket state/);
    assert.doesNotMatch(
      outcome.message,
      /re-dispatching with corrective prompt/,
    );
  } finally {
    cleanup();
  }
});

// Ticket 01 (qa-e2e-quick-2026-10-19): the typed tool-loop codes surface
// verbatim in refusalCode at the initial-dispatch exit; legacy DispatchError
// codes keep the generic DISPATCH_FAILED surface their consumers match on.
test("ticket 01: a TOOL_LOOP_BUDGET_EXHAUSTED dispatch raise names the code in refusalCode and audit", async () => {
  const dir = makeTempDir();
  try {
    seedRepo(dir);
    const ticketPath = seedNeedsTriageTicket(dir);

    const override = async (): Promise<Envelope> => {
      throw new DispatchError(
        "TOOL_LOOP_BUDGET_EXHAUSTED",
        "triage",
        "tool-loop budget exhausted at 40 steps; no envelope produced (steps=40 commit_calls=0)",
        { trigger: "step_ceiling", steps: 40, commit_calls: 0 },
      );
    };

    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: override,
    });

    assert.equal(outcome.kind, "refused");
    if (outcome.kind !== "refused") return;
    assert.equal(
      outcome.refusalCode,
      "TOOL_LOOP_BUDGET_EXHAUSTED",
      `refusalCode must be the typed code; got: ${outcome.refusalCode}`,
    );
    assert.match(outcome.message, /TOOL_LOOP_BUDGET_EXHAUSTED/);

    const onDisk = readFileSync(ticketPath, "utf8");
    assert.match(
      onDisk,
      /dispatch\(triage\): TOOL_LOOP_BUDGET_EXHAUSTED — /,
      "the written audit event must name the typed code",
    );
  } finally {
    cleanup();
  }
});

test("ticket 01: legacy DispatchError codes keep the generic DISPATCH_FAILED refusalCode", async () => {
  const dir = makeTempDir();
  try {
    seedRepo(dir);
    const ticketPath = seedNeedsTriageTicket(dir);

    const override = async (): Promise<Envelope> => {
      throw new DispatchError(
        "SPAWN_FAILED",
        "triage",
        "planner subgraph completed without producing an envelope",
      );
    };

    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: override,
    });

    assert.equal(outcome.kind, "refused");
    if (outcome.kind !== "refused") return;
    assert.equal(
      outcome.refusalCode,
      "DISPATCH_FAILED",
      `legacy codes must keep the generic surface; got: ${outcome.refusalCode}`,
    );
    assert.match(outcome.message, /SPAWN_FAILED/);
  } finally {
    cleanup();
  }
});

// Ticket anti-thrash-guards/01: the tool-call precondition's typed code
// surfaces verbatim in refusalCode, the same way the other typed tool-loop
// codes do. Before this, the refusal was a plain `Error` and every
// consumer saw the generic DISPATCH_FAILED.
test("anti-thrash-guards/01: a TOOL_PHASE_NO_TOOL_CALL dispatch raise names the code in refusalCode and audit", async () => {
  const dir = makeTempDir();
  try {
    seedRepo(dir);
    const ticketPath = seedNeedsTriageTicket(dir);

    const override = async (): Promise<Envelope> => {
      throw new DispatchError(
        "TOOL_PHASE_NO_TOOL_CALL",
        "triage",
        "the tool phase produced no tool calls; a role that produced no tool call at all planned and stopped.",
        { trigger: "no_tool_call" },
      );
    };

    const outcome = await dispatchUnderLock({
      ticketPath,
      feature: FEATURE,
      cwd: dir,
      generateEventId: genEvents(),
      runAgentOverride: override,
    });

    assert.equal(outcome.kind, "refused");
    if (outcome.kind !== "refused") return;
    assert.equal(
      outcome.refusalCode,
      "TOOL_PHASE_NO_TOOL_CALL",
      `refusalCode must be the typed code; got: ${outcome.refusalCode}`,
    );
    assert.match(outcome.message, /TOOL_PHASE_NO_TOOL_CALL/);

    const onDisk = readFileSync(ticketPath, "utf8");
    assert.match(
      onDisk,
      /dispatch\(triage\): TOOL_PHASE_NO_TOOL_CALL — /,
      "the written audit event must name the typed code",
    );
  } finally {
    cleanup();
  }
});
