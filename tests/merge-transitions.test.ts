import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  readTicket,
  withTicketLock,
  writeTicketAtomically,
} from "../lib/ticket-file.ts";
import { decideTransition, type DecideInputs } from "../lib/orchestrator-decide.ts";
import type { FlattenedEnvelope, OutputArtifact } from "../lib/engine/envelope.ts";
import type { AuditEvent } from "../lib/audit-log.ts";
import {
  MERGE_GUARDS,
  buildMergeAnalysis,
  buildMergeGuardCheck,
  buildMergeRecord,
  type MergeAnalysis,
  type MergeGuardCheck,
  type MergeRecord,
} from "../lib/merge-analysis.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-merge-smoke-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

let eventCounter = 0;

function nextEventId(): string {
  eventCounter += 1;
  return `evt-${eventCounter.toString().padStart(4, "0")}`;
}

function resetCounter(): void {
  eventCounter = 0;
}

const MERGE_TICKET_ID = ".scratch/l3sf-v0/issues/09-merge-sub-agent.md";

function makeAgentResult(overrides: Partial<FlattenedEnvelope> = {}): FlattenedEnvelope {
  return {
    operation_id: "op-default",
    ticket_id: MERGE_TICKET_ID,
    agent: "l3sf-merge",
    status: "succeeded",
    proposed_state: null,
    current_state_observed: "ready-to-merge",
    reason: "stub",
    output_artifacts: [],
    evidence_refs: [],
    warnings: [],
    errors: [],
    created_at: "2025-01-01T00:00:00Z",
    triage_analysis: null,
    refine_analysis: null,
    refine_approval: null,
    implement_analysis: null,
    review_analysis: null,
    verification_analysis: null,
    merge_analysis: null,
    ci_analysis: null,
    ...overrides,
  };
}

// The audit trail a ready-to-merge ticket carries: T11 (implementation commit
// `abc1234`), T18 (approved review -> review-1), T20 (passing verification ->
// verification-1), T26 (human merge approval -> approval-1). The merge gate
// reads this trail, so every smoke fixture and guard-rejection test roots the
// merge at commit `abc1234` with these artifact references unless a test
// deliberately changes one side.
function t11Event(): AuditEvent {
  return {
    event_id: "evt-t11",
    ticket_id: MERGE_TICKET_ID,
    event_type: "transition",
    transition_id: "T11",
    from_state: "ready-to-implement",
    to_state: "ready-for-ci",
    actor_type: "orchestrator",
    actor_id: "l3sf-orchestrator",
    operation_id: "op-t11",
    reason:
      "implemented AC-001 [commit: abc1234; spec 1.0.0; acceptance criteria 1.1.0]",
    evidence_refs: [],
    timestamp: "2025-01-01T00:00:00Z",
  };
}

function t18Event(): AuditEvent {
  return {
    event_id: "evt-t18",
    ticket_id: MERGE_TICKET_ID,
    event_type: "transition",
    transition_id: "T18",
    from_state: "ready-for-review",
    to_state: "ready-for-verify",
    actor_type: "orchestrator",
    actor_id: "l3sf-orchestrator",
    operation_id: "op-t18",
    reason: "[review: approved; commit abc1234; 0 blocking findings out of 1]",
    evidence_refs: [{ artifact_id: "review-1" }],
    timestamp: "2025-01-01T00:00:00Z",
  };
}

function t20Event(): AuditEvent {
  return {
    event_id: "evt-t20",
    ticket_id: MERGE_TICKET_ID,
    event_type: "transition",
    transition_id: "T20",
    from_state: "ready-for-verify",
    to_state: "awaiting-human-decision",
    actor_type: "orchestrator",
    actor_id: "l3sf-orchestrator",
    operation_id: "op-t20",
    reason:
      "[verification: passed; commit abc1234; criteria: AC-001=passed; commands: npm run test]",
    evidence_refs: [{ artifact_id: "verification-1" }],
    timestamp: "2025-01-01T00:00:00Z",
  };
}

// Same shape as t26Event but for the T23 (verify blocked → human) route:
// the verification is honest `blocked` over scoped not_run criteria and the
// artifact ref still names the verification run (rerun ticket 09).
function t23Event(): AuditEvent {
  return {
    event_id: "evt-t23",
    ticket_id: MERGE_TICKET_ID,
    event_type: "transition",
    transition_id: "T23",
    from_state: "ready-for-verify",
    to_state: "awaiting-human-decision",
    actor_type: "agent",
    actor_id: "l3sf-verify",
    operation_id: "op-t23",
    reason:
      "[verification: blocked; commit abc1234; unverified criteria: AC-002=not_run]",
    evidence_refs: [{ artifact_id: "verification-1" }],
    timestamp: "2025-01-01T00:01:00Z",
  };
}

function t26Event(): AuditEvent {
  return {
    event_id: "evt-t26",
    ticket_id: MERGE_TICKET_ID,
    event_type: "transition",
    transition_id: "T26",
    from_state: "awaiting-human-decision",
    to_state: "ready-to-merge",
    actor_type: "human",
    actor_id: "human-alice",
    operation_id: "op-t26",
    reason: "human approves merging commit abc1234 into main",
    evidence_refs: [{ artifact_id: "approval-1" }],
    timestamp: "2025-01-01T00:00:00Z",
  };
}

function readyToMergeAudit(): AuditEvent[] {
  return [t11Event(), t18Event(), t20Event(), t26Event()];
}

function t11AuditLine(): string {
  return JSON.stringify(t11Event());
}

function t18AuditLine(): string {
  return JSON.stringify(t18Event());
}

function t20AuditLine(): string {
  return JSON.stringify(t20Event());
}

function t26AuditLine(): string {
  return JSON.stringify(t26Event());
}

const TICKET_BODY = `# 09: Merge Sub-agent

**What to build:** A ready-to-merge ticket is dispatched to the Merge Sub-agent, which validates all merge guards and performs the merge.
`;

function ticketPathIn(dir: string): string {
  return join(dir, ".scratch", "l3sf-v0", "issues", "09-merge-sub-agent.md");
}

function mergeArtifact(id = "merge-record-1"): OutputArtifact {
  return {
    artifact_id: id,
    type: "merge-record",
    uri: "file:///.scratch/l3sf-v0/merges/09-merge-sub-agent/merge-record.json",
    content_sha256: "abc",
    created_at: "2025-01-01T00:00:02Z",
  };
}

function passingGuard(guard: MergeGuardCheck["guard"]): MergeGuardCheck {
  return buildMergeGuardCheck({
    guard,
    status: "passed",
    notes: `observed ${guard}`,
  });
}

function allPassingGuards(): MergeGuardCheck[] {
  return MERGE_GUARDS.map(passingGuard);
}

function makeRecord(overrides: Partial<MergeRecord> = {}): MergeRecord {
  return buildMergeRecord({
    ticket_id: MERGE_TICKET_ID,
    source_branch: "feat/09-merge",
    target_branch: "main",
    approved_commit_sha: "abc1234",
    merge_commit_sha: "deadbeef",
    merge_strategy: "merge",
    merged_at: "2025-01-01T00:00:02Z",
    verification_artifact_id: "verification-1",
    review_artifact_id: "review-1",
    human_approval_id: "approval-1",
    ...overrides,
  });
}

function makeMerge(overrides: Partial<MergeAnalysis> = {}): MergeAnalysis {
  return buildMergeAnalysis({
    result: "merged",
    source_branch: "feat/09-merge",
    target_branch: "main",
    approved_commit_sha: "abc1234",
    merge_strategy: "merge",
    guard_checks: allPassingGuards(),
    conflict_detected: false,
    merge_record: makeRecord(),
    reason: "all merge guards validated; merged feat/09-merge into main",
    ...overrides,
  });
}

function inputs(overrides: Partial<DecideInputs>): DecideInputs {
  return {
    ticket: {
      filePath: MERGE_TICKET_ID,
      status: "ready-to-merge",
      preamble: "",
      body: TICKET_BODY,
      auditEvents: readyToMergeAudit(),
      evidenceSha: null,
      evidenceRecordedAt: null,
    },
    agentResult: makeAgentResult(),
    actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
    timestamp: "2025-01-01T00:00:02Z",
    generateEventId: nextEventId,
    ...overrides,
  };
}

async function recordDecision(
  path: string,
  decision: ReturnType<typeof decideTransition>,
): Promise<void> {
  assert.equal(
    decision.kind,
    "transition",
    `expected transition: ${decision.kind === "rejection" ? decision.reason : ""}`,
  );
  if (decision.kind !== "transition") return;
  await withTicketLock(path, async () => {
    await writeTicketAtomically(path, decision.newDraft);
  });
}

function createMergeTicket(dir: string): string {
  const ticketPath = ticketPathIn(dir);
  mkdirSync(join(dir, ".scratch", "l3sf-v0", "issues"), { recursive: true });
  writeFileSync(
    ticketPath,
    "Status: ready-to-merge\n\n" +
      TICKET_BODY +
      "## Audit\n" +
      t11AuditLine() +
      "\n" +
      t18AuditLine() +
      "\n" +
      t20AuditLine() +
      "\n" +
      t26AuditLine() +
      "\n",
    "utf8",
  );
  return ticketPath;
}
// Ticket 09 (rerun bug 09): the merge gate accepts the human-approved
// T23 route — a `blocked` verification (scoped not_run) that T26 (ship)
// follows. Keyed on the audit list, no LLM, no file I/O in the decide step.
test("smoke: T23 (blocked verify) + T26 (human ship) merges via T28", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const issuesDir = join(dir, ".scratch", "l3sf-v0", "issues");
    mkdirSync(issuesDir, { recursive: true });
    const ticketPath = join(
      dir,
      ".scratch",
      "l3sf-v0",
      "issues",
      "09-merge-sub-agent.md",
    );
    writeFileSync(
      ticketPath,
      "Status: ready-to-merge\n\n" +
        TICKET_BODY +
        "## Audit\n" +
        t11AuditLine() +
        "\n" +
        t18AuditLine() +
        "\n" +
        JSON.stringify(t23Event()) +
        "\n" +
        t26AuditLine() +
        "\n",
      "utf8",
    );
    const ticket = await readTicket(ticketPath);
    assert.equal(ticket.status, "ready-to-merge");
    assert.deepEqual(
      ticket.auditEvents.map((e) => e.transition_id),
      ["T11", "T18", "T23", "T26"],
    );

    const decision = decideTransition({
      ticket,
      agentResult: makeAgentResult({
        operation_id: "op-merge-002",
        status: "succeeded",
        proposed_state: "done",
        current_state_observed: "ready-to-merge",
        reason: "all merge guards validated at commit abc1234 (T23 route)",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        created_at: "2025-01-01T00:00:02Z",
        merge_analysis: makeMerge(),
      }),
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:02Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T28");
    assert.equal(decision.toState, "done");
  } finally {
    cleanup();
  }
});

// --- Smoke tests (the full merge main paths, with file I/O) ---
test("smoke: ready-to-merge -> all guards pass -> merge executes (T28) -> done with the full merge_record in ## Audit", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = createMergeTicket(dir);
    let ticket = await readTicket(ticketPath);
    assert.equal(ticket.status, "ready-to-merge");
    assert.deepEqual(
      ticket.auditEvents.map((e) => e.transition_id),
      ["T11", "T18", "T20", "T26"],
    );

    const artifact = mergeArtifact();
    const decision = decideTransition({
      ticket,
      agentResult: makeAgentResult({
        operation_id: "op-merge-001",
        status: "succeeded",
        proposed_state: "done",
        current_state_observed: "ready-to-merge",
        reason: "all merge guards validated at commit abc1234",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        created_at: "2025-01-01T00:00:02Z",
        merge_analysis: makeMerge(),
      }),
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:02Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T28");
    assert.equal(decision.toState, "done");

    // The full merge_record must be carried in the audit event's reason so
    // `## Audit` is self-describing (ticket 09 item 11).
    const reason = decision.auditEvent.reason;
    assert.match(reason, /merge: succeeded/);
    assert.match(reason, /ticket \.scratch\/l3sf-v0\/issues\/09-merge-sub-agent\.md/);
    assert.match(reason, /source feat\/09-merge/);
    assert.match(reason, /target main/);
    assert.match(reason, /approved_commit abc1234/);
    assert.match(reason, /merge_commit deadbeef/);
    assert.match(reason, /strategy merge/);
    assert.match(reason, /merged_at 2025-01-01T00:00:02Z/);
    assert.match(reason, /verification verification-1/);
    assert.match(reason, /review review-1/);
    assert.match(reason, /human_approval approval-1/);
    await recordDecision(ticketPath, decision);

    ticket = await readTicket(ticketPath);
    assert.equal(ticket.status, "done");
    assert.deepEqual(
      ticket.auditEvents.map((e) => e.transition_id),
      ["T11", "T18", "T20", "T26", "T28"],
    );
    assert.match(ticket.auditEvents[4]?.reason ?? "", /merge: succeeded/);

    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
    assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");
  } finally {
    cleanup();
  }
});

test("smoke: merge accepts a full-length approved commit with the audited 7-char prefix (same commit)", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = createMergeTicket(dir);
    const ticket = await readTicket(ticketPath);

    const fullSha = "abc1234" + "0".repeat(33);
    const decision = decideTransition({
      ticket,
      agentResult: makeAgentResult({
        operation_id: "op-merge-prefix",
        status: "succeeded",
        proposed_state: "done",
        current_state_observed: "ready-to-merge",
        reason: "merging the approved commit at its full SHA",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        created_at: "2025-01-01T00:00:03Z",
        merge_analysis: makeMerge({
          approved_commit_sha: fullSha,
          merge_record: makeRecord({ approved_commit_sha: fullSha }),
        }),
      }),
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:03Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T28");
    assert.match(decision.auditEvent.reason, new RegExp(`approved_commit ${fullSha}`));
  } finally {
    cleanup();
  }
});

test("smoke: ready-to-merge -> merge conflict (T29) -> awaiting-human-decision with the conflict recorded", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = createMergeTicket(dir);
    const ticket = await readTicket(ticketPath);

    const artifact = mergeArtifact("merge-record-2");
    const decision = decideTransition({
      ticket,
      agentResult: makeAgentResult({
        operation_id: "op-merge-002",
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        current_state_observed: "ready-to-merge",
        reason: "merge conflict in src/feature.ts at commit abc1234",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "merge-record-2" }],
        created_at: "2025-01-01T00:00:02Z",
        merge_analysis: makeMerge({
          result: "human_decision_required",
          conflict_detected: true,
          merge_record: null,
          reason: "git reported a merge conflict in src/feature.ts; a human must decide",
        }),
      }),
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:02Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T29");
    assert.equal(decision.toState, "awaiting-human-decision");
    assert.match(decision.auditEvent.reason, /merge: human_decision_required/);
    assert.match(decision.auditEvent.reason, /conflict true/);
    assert.match(decision.auditEvent.reason, /src\/feature\.ts/);
    await recordDecision(ticketPath, decision);

    const after = await readTicket(ticketPath);
    assert.equal(after.status, "awaiting-human-decision");
    assert.deepEqual(
      after.auditEvents.map((e) => e.transition_id),
      ["T11", "T18", "T20", "T26", "T29"],
    );
    assert.match(after.auditEvents[4]?.reason ?? "", /merge: human_decision_required/);
  } finally {
    cleanup();
  }
});

test("smoke: ready-to-merge -> a guard fails (T29) -> awaiting-human-decision with the failed guard recorded", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = createMergeTicket(dir);
    const ticket = await readTicket(ticketPath);

    const failedGuards = allPassingGuards().map((c) =>
      c.guard === "merge_strategy_authorized"
        ? buildMergeGuardCheck({
            guard: c.guard,
            status: "failed",
            notes: "target main is protected from rebase merges",
          })
        : c,
    );
    const decision = decideTransition({
      ticket,
      agentResult: makeAgentResult({
        operation_id: "op-merge-003",
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        current_state_observed: "ready-to-merge",
        reason: "the rebase strategy is not authorized for the protected target",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        created_at: "2025-01-01T00:00:02Z",
        merge_analysis: makeMerge({
          result: "human_decision_required",
          merge_strategy: "rebase",
          conflict_detected: false,
          guard_checks: failedGuards,
          merge_record: null,
          reason: "guard failure: the rebase strategy is not authorized for the protected target",
        }),
      }),
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:02Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T29");
    assert.equal(decision.toState, "awaiting-human-decision");
    assert.match(decision.auditEvent.reason, /merge: human_decision_required/);
    assert.match(decision.auditEvent.reason, /merge_strategy_authorized/);
    assert.match(decision.auditEvent.reason, /protected/);
  } finally {
    cleanup();
  }
});

// --- Guard rejections (step 9i; no file I/O) ---

test("reject: T28 without merge_analysis is rejected", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "done",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        merge_analysis: null,
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /merge_analysis/);
});

test("reject: the merge refuses an approved commit that differs materially from the audit-trail implementation commit", () => {
  resetCounter();
  // The audit pins commit `abc1234` (the T11 event). A merge whose approved
  // commit is a different tree must be rejected — the Merge Agent may not
  // merge a commit that differs materially from the commit referenced by human
  // approval (spec ID #15, ticket 09 item 12).
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "done",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        merge_analysis: makeMerge({
          approved_commit_sha: "deadbeef",
          merge_record: makeRecord({ approved_commit_sha: "deadbeef" }),
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /## Audit/);
});

test("reject: T28 with a non-SHA approved_commit_sha is rejected", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "done",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        merge_analysis: makeMerge({
          approved_commit_sha: "not-a-sha",
          merge_record: makeRecord({ approved_commit_sha: "not-a-sha" }),
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /approved_commit_sha/);
});

test("reject: T28 whose merge result is not 'merged' is rejected", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "done",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        merge_analysis: makeMerge({
          result: "human_decision_required",
          conflict_detected: true,
          merge_record: null,
          reason: "stopped for a conflict",
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /'merged'/);
});

test("reject: T28 with a failed merge guard is rejected", () => {
  resetCounter();
  const failed = allPassingGuards().map((c) =>
    c.guard === "no_unresolved_blocking_findings"
      ? buildMergeGuardCheck({
          guard: c.guard,
          status: "failed",
          notes: "a blocking review finding is unresolved",
        })
      : c,
  );
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "done",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        merge_analysis: makeMerge({ guard_checks: failed }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /every merge guard/);
});

test("reject: T28 reporting a merge conflict is rejected (conflicts route to a human via T29)", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "done",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        merge_analysis: makeMerge({ conflict_detected: true }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /conflict_detected/);
});

test("reject: T28 without a merge_record is rejected", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "done",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        merge_analysis: makeMerge({ merge_record: null }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /merge_record/);
});

test("reject: T28 with a non-SHA merge_commit_sha in the record is rejected", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "done",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        merge_analysis: makeMerge({
          merge_record: makeRecord({ merge_commit_sha: "not-a-sha" }),
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /merge_commit_sha/);
});

test("reject: T28 whose review artifact does not resolve to the approved review (T18) is rejected", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "done",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        merge_analysis: makeMerge({
          merge_record: makeRecord({ review_artifact_id: "review-99" }),
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /review_artifact_id/);
});

test("reject: T28 whose verification artifact does not resolve to the passing verification (T20) is rejected", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "done",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        merge_analysis: makeMerge({
          merge_record: makeRecord({ verification_artifact_id: "verification-99" }),
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /verification_artifact_id/);
});

test("reject: T28 whose human_approval_id does not resolve to the recorded merge approval (T26) is rejected", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "done",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        merge_analysis: makeMerge({
          merge_record: makeRecord({ human_approval_id: "approval-99" }),
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /human_approval_id/);
});

test("reject: T28 from a failed agent is rejected (failing agents must not advance)", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "failed",
        proposed_state: "done",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        merge_analysis: makeMerge(),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /failing agents must not advance/);
});

test("reject: T29 whose merge result is not 'human_decision_required' is rejected", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        merge_analysis: makeMerge({ result: "merged" }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /human_decision_required/);
});

test("reject: T29 with no failed guard and no conflict is rejected (nothing grounds the human decision)", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        merge_analysis: makeMerge({
          result: "human_decision_required",
          conflict_detected: false,
          merge_record: null,
          reason: "stopped for no recorded reason",
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /failed merge guard or a recorded merge conflict/);
});

test("reject: T29 carrying a merge_record is rejected (no merge happened)", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        merge_analysis: makeMerge({
          result: "human_decision_required",
          conflict_detected: true,
          merge_record: makeRecord(),
          reason: "unexpected record",
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /merge_record/);
});

test("reject: T29 from a succeeded agent is rejected", () => {
  resetCounter();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "succeeded",
        proposed_state: "awaiting-human-decision",
        output_artifacts: [mergeArtifact()],
        evidence_refs: [{ artifact_id: "merge-record-1" }],
        merge_analysis: makeMerge({
          result: "human_decision_required",
          conflict_detected: true,
          merge_record: null,
          reason: "conflict",
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /human_decision_required/);
});

test("reject: T28/T29 require a merge-record type artifact (policy evidence type)", () => {
  resetCounter();
  const reviewOnlyArtifact: OutputArtifact = {
    artifact_id: "review-9",
    type: "review",
    uri: "file:///mock-review",
    content_sha256: "abc",
    created_at: "2025-01-01T00:00:01Z",
  };
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "done",
        output_artifacts: [reviewOnlyArtifact],
        evidence_refs: [{ artifact_id: "review-9" }],
        merge_analysis: makeMerge(),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /merge-record/);
});

function assertRejection(
  d: ReturnType<typeof decideTransition>,
): asserts d is Extract<ReturnType<typeof decideTransition>, { kind: "rejection" }> {
  assert.equal(d.kind, "rejection");
}