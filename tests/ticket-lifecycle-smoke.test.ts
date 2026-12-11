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
  appendAuditEventToTicket,
  readTicket,
  withTicketLock,
  writeTicketAtomically,
} from "../lib/ticket-file.ts";
import { decideTransition } from "../lib/orchestrator-decide.ts";
import type { FlattenedEnvelope } from "../lib/engine/envelope.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-smoke-"));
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

function makeAgentResult(overrides: Partial<FlattenedEnvelope>): FlattenedEnvelope {
  return {
    operation_id: "op-default",
    ticket_id: ".scratch/l3sf-v0/issues/03-ticket-lifecycle-audit-decision.md",
    agent: "l3sf-triage",
    status: "succeeded",
    proposed_state: null,
    current_state_observed: "needs-triage",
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

const SMOKE_TICKET_BODY = `# 03: Ticket lifecycle + audit emitter + decision procedure

Stub body.
`;

test("smoke: drives a ticket from needs-triage -> needs-info -> needs-triage with audit history", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = join(
      dir,
      ".scratch",
      "l3sf-v0",
      "issues",
      "03-ticket-lifecycle-audit-decision.md",
    );
    mkdirSync(join(dir, ".scratch", "l3sf-v0", "issues"), { recursive: true });
    writeFileSync(ticketPath, "Status: needs-triage\n\n" + SMOKE_TICKET_BODY + "## Audit\n");

    // --- Transition 1: needs-triage -> needs-info (T01) ---
    const initial = await readTicket(ticketPath);
    assert.equal(initial.status, "needs-triage");
    assert.equal(initial.auditEvents.length, 0);

    const triageResult1 = makeAgentResult({
      operation_id: "op-001",
      proposed_state: "needs-info",
      current_state_observed: "needs-triage",
      reason: "missing context",
      created_at: "2025-01-01T00:00:01Z",
      triage_analysis: {
        classification: { work_type: "feature", urgency: "medium", impact: "medium", dependencies: [], risks: [] },
        duplicate_analysis: { is_duplicate: false, candidate_ticket_ids: [], similarity_reason: "missing context", recommended_action: "continue_investigation" },
        body_quote: "# 03: Ticket lifecycle + audit emitter + decision procedure",
      },
    });
    const decision1 = decideTransition({
      ticket: initial,
      agentResult: triageResult1,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:01Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision1.kind, "transition", `expected transition, got rejection: ${decision1.kind === "rejection" ? decision1.reason : ""}`);
    if (decision1.kind !== "transition") return;

    await withTicketLock(ticketPath, async () => {
      await writeTicketAtomically(ticketPath, decision1.newDraft);
    });

    const afterFirst = await readTicket(ticketPath);
    assert.equal(afterFirst.status, "needs-info");
    assert.equal(afterFirst.auditEvents.length, 1);
    assert.equal(afterFirst.auditEvents[0]?.event_type, "transition");
    assert.equal(afterFirst.auditEvents[0]?.transition_id, "T01");
    assert.equal(afterFirst.auditEvents[0]?.from_state, "needs-triage");
    assert.equal(afterFirst.auditEvents[0]?.to_state, "needs-info");

    // --- Transition 2: needs-info -> needs-triage (T05) ---
    const triageResult2 = makeAgentResult({
      operation_id: "op-002",
      proposed_state: "needs-triage",
      current_state_observed: "needs-info",
      reason: "info received",
      created_at: "2025-01-01T00:00:02Z",
    });
    const decision2 = decideTransition({
      ticket: afterFirst,
      agentResult: triageResult2,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:02Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision2.kind, "transition", `expected transition, got rejection: ${decision2.kind === "rejection" ? decision2.reason : ""}`);
    if (decision2.kind !== "transition") return;

    await withTicketLock(ticketPath, async () => {
      await writeTicketAtomically(ticketPath, decision2.newDraft);
    });

    const afterSecond = await readTicket(ticketPath);
    assert.equal(afterSecond.status, "needs-triage");
    assert.equal(afterSecond.auditEvents.length, 2);
    assert.deepEqual(
      afterSecond.auditEvents.map((e) => e.transition_id),
      ["T01", "T05"],
    );
    assert.deepEqual(
      afterSecond.auditEvents.map((e) => e.to_state),
      ["needs-info", "needs-triage"],
    );

    // No .tmp or .lock artifacts should remain.
    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
    assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");
  } finally {
    cleanup();
  }
});

test("smoke: rejection leaves Status unchanged and appends a rejection event", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = join(
      dir,
      ".scratch",
      "l3sf-v0",
      "issues",
      "03-ticket-lifecycle-audit-decision.md",
    );
    mkdirSync(join(dir, ".scratch", "l3sf-v0", "issues"), { recursive: true });
    writeFileSync(ticketPath, "Status: needs-triage\n\n" + SMOKE_TICKET_BODY + "## Audit\n");

    const initial = await readTicket(ticketPath);
    // Attempt an illegal transition: needs-triage -> done.
    const badResult = makeAgentResult({
      operation_id: "op-bad",
      proposed_state: "done",
      current_state_observed: "needs-triage",
    });
    const decision = decideTransition({
      ticket: initial,
      agentResult: badResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:01Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "rejection");
    if (decision.kind !== "rejection") return;

    // Rejections do NOT modify the ticket; they only append an audit event.
    await appendAuditEventToTicket(ticketPath, decision.auditEvent);

    const after = await readTicket(ticketPath);
    assert.equal(after.status, "needs-triage", "rejection must not change Status");
    assert.equal(after.auditEvents.length, 1);
    assert.equal(after.auditEvents[0]?.event_type, "rejection");
    assert.equal(after.auditEvents[0]?.transition_id, "");
    assert.equal(after.auditEvents[0]?.from_state, "needs-triage");
    assert.equal(after.auditEvents[0]?.to_state, "needs-triage");
    assert.match(after.auditEvents[0]?.reason ?? "", /not a legal current-scope transition/);
  } finally {
    cleanup();
  }
});

test("smoke: rejects an out-of-sync current_state_observed with audit history intact", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = join(
      dir,
      ".scratch",
      "l3sf-v0",
      "issues",
      "03-ticket-lifecycle-audit-decision.md",
    );
    mkdirSync(join(dir, ".scratch", "l3sf-v0", "issues"), { recursive: true });
    writeFileSync(ticketPath, "Status: needs-info\n\n" + SMOKE_TICKET_BODY + "## Audit\n");

    const initial = await readTicket(ticketPath);
    assert.equal(initial.status, "needs-info");

    // Agent thinks the ticket is in `needs-triage` (stale observation).
    const staleResult = makeAgentResult({
      operation_id: "op-stale",
      proposed_state: "ready-to-spec",
      current_state_observed: "needs-triage",
    });
    const decision = decideTransition({
      ticket: initial,
      agentResult: staleResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:01Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "rejection");
    if (decision.kind !== "rejection") return;

    await appendAuditEventToTicket(ticketPath, decision.auditEvent);

    const after = await readTicket(ticketPath);
    assert.equal(after.status, "needs-info", "stale observation must not change Status");
    assert.equal(after.auditEvents.length, 1);
    assert.match(after.auditEvents[0]?.reason ?? "", /stale observation/);
  } finally {
    cleanup();
  }
});