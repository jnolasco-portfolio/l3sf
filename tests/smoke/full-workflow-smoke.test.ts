// End-to-end happy path smoke test (issue 10) — the v0 acceptance criterion:
// drives ONE ticket from `needs-triage` to `done` through `decideTransition`
// using canned envelopes so all six Sub-agents and both human gates are
// exercised deterministically. See tests/smoke/README.md.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  readTicket,
  withTicketLock,
  writeTicketAtomically,
  appendAuditEventToTicket,
  type ParsedTicket,
} from "../../lib/ticket-file.ts";
import {
  decideTransition,
  type DecisionActor,
  type Decision,
} from "../../lib/orchestrator-decide.ts";
import { validateAgentResult, type AgentResult } from "../../lib/agent-result.ts";
import { validateAuditEvent, type AuditEvent } from "../../lib/audit-log.ts";
import { parseRefineSpec, specMetadataMatches } from "../../lib/refine-spec.ts";
import type { TicketState } from "../../lib/state-machine.ts";
import {
  TICKET_ID,
  TICKET_SLUG,
  IMPLEMENT_COMMIT,
  buildSpecFileContent,
  triageEnvelope,
  refineEnvelope,
  refinementApprovalEnvelope,
  implementEnvelope,
  ciPassEnvelope,
  reviewEnvelope,
  verifyEnvelope,
  mergeApprovalEnvelope,
  mergeEnvelope,
} from "./canned-envelopes.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsf-e2e-smoke-"));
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

const ORCHESTRATOR: DecisionActor = {
  actorType: "orchestrator",
  actorId: "dsf-orchestrator",
};

const HUMAN_APPROVER: DecisionActor = {
  actorType: "human",
  actorId: "human-smoke-fixture",
};

// The ticket exactly as the Orchestrator creates one on a user request: a
// `Status: needs-triage` line, the request body, and an empty `## Audit`.
const FRESH_TICKET_CONTENT = (`Status: needs-triage

# ${TICKET_SLUG}: Add a greeting endpoint

Return a canned greeting from GET /greeting so users have a hello-world
endpoint to call.

## Audit
`);

function ticketPathIn(dir: string): string {
  return join(dir, ...TICKET_ID.split("/"));
}

function seedFreshTicket(dir: string): string {
  const ticketPath = ticketPathIn(dir);
  mkdirSync(join(dir, ...TICKET_ID.split("/").slice(0, -1)), { recursive: true });
  writeFileSync(ticketPath, FRESH_TICKET_CONTENT, "utf8");
  return ticketPath;
}

function assertTicketConsistent(ticket: ParsedTicket): void {
  // Every audit event must be schema-valid; `readTicket` already rejects a
  // malformed `## Audit`, so this guards against a well-formed-but-invalid line.
  for (const event of ticket.auditEvents) {
    assert.ok(
      validateAuditEvent(event),
      `audit event '${event.event_id}' failed schema validation`,
    );
  }
}

interface StepOutcome {
  transitionId: string;
  fromState: TicketState;
  toState: TicketState;
  event: AuditEvent;
}

// Feed one canned envelope to the decision procedure and, if accepted, persist
// the new draft under the per-ticket lock. Mirrors the Orchestrator's step 3
// (validate) -> 13-step procedure -> step 11 (atomic write) flow.
async function applyTransition(
  ticketPath: string,
  envelope: AgentResult,
  expectedFrom: TicketState,
  actor: DecisionActor,
  timestamp: string,
): Promise<StepOutcome> {
  const validation = validateAgentResult(envelope);
  assert.ok(
    validation.ok,
    `agent_result failed envelope validation: ${
      validation.ok ? "" : validation.issues.map((i) => `${i.path}: ${i.message}`).join("; ")
    }`,
  );
  if (!validation.ok) throw new Error("unreachable");

  const ticket = await readTicket(ticketPath);
  assert.equal(
    ticket.status,
    expectedFrom,
    `expected the ticket in '${expectedFrom}' before this step`,
  );

  const decision: Decision = decideTransition({
    ticket,
    agentResult: envelope,
    actor,
    timestamp,
    generateEventId: nextEventId,
  });

  assert.equal(
    decision.kind,
    "transition",
    `expected transition from '${expectedFrom}', got rejection: ${
      decision.kind === "rejection" ? decision.reason : ""
    }`,
  );
  if (decision.kind !== "transition") throw new Error("unreachable");

  assert.equal(
    envelope.status,
    "succeeded",
    "the canned happy-path envelopes must all report success",
  );

  await withTicketLock(ticketPath, async () => {
    await writeTicketAtomically(ticketPath, decision.newDraft);
  });

  const after = await readTicket(ticketPath);
  assertTicketConsistent(after);

  return {
    transitionId: decision.transitionId,
    fromState: decision.fromState as TicketState,
    toState: decision.toState as TicketState,
    event: decision.auditEvent,
  };
}

async function assertNoWorkflowResidue(ticketPath: string): Promise<void> {
  assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
  assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");
}

// Fire a gate-skip attempt (an orchestrator envelope that claims the crossing
// transition but carries no approval evidence and nulls the agent block) and
// assert the decision procedure refuses it, records a rejection audit event,
// and leaves the ticket parked at the gate.
async function assertGateBypassRejected(
  ticketPath: string,
  baseEnvelope: AgentResult,
  nullBlock: Record<string, null>,
  parkAt: TicketState,
  proposed: TicketState,
  timestamp: string,
): Promise<void> {
  const ticket = await readTicket(ticketPath);
  const decision = decideTransition({
    ticket,
    agentResult: {
      ...baseEnvelope,
      agent: "dsf-orchestrator",
      status: "succeeded",
      proposed_state: proposed,
      current_state_observed: parkAt,
      reason: `attempt to skip the human gate at '${parkAt}'`,
      output_artifacts: [],
      evidence_refs: [],
      ...nullBlock,
    },
    actor: ORCHESTRATOR,
    timestamp,
    generateEventId: nextEventId,
  });
  assert.equal(decision.kind, "rejection");
  if (decision.kind !== "rejection") return;
  assert.match(
    decision.reason,
    /(approval|evidence_refs is empty)/,
    `the gate at '${parkAt}' must refuse the skip`,
  );

  await appendAuditEventToTicket(ticketPath, decision.auditEvent);
  const after = await readTicket(ticketPath);
  assert.equal(after.status, parkAt, "a bypass attempt must not advance the ticket");
  assert.equal(after.auditEvents.length, 1);
  assert.equal(after.auditEvents[0]?.event_type, "rejection");
  assertTicketConsistent(after);
}

test("smoke: one ticket driven needs-triage -> done through all six Sub-agents and both human gates", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = seedFreshTicket(dir);

    // The fresh state: `needs-triage`, no audit history.
    const initial = await readTicket(ticketPath);
    assert.equal(initial.status, "needs-triage");
    assert.equal(initial.auditEvents.length, 0);

    // --- Sub-agent 1: Triage (T02: needs-triage -> ready-to-spec) ---
    const triage = await applyTransition(
      ticketPath,
      triageEnvelope("2026-09-16T00:00:01Z"),
      "needs-triage",
      ORCHESTRATOR,
      "2026-09-16T00:00:01Z",
    );
    assert.equal(triage.transitionId, "T02");
    assert.equal(triage.fromState, "needs-triage");
    assert.equal(triage.toState, "ready-to-spec");

    // --- Sub-agent 2: Refine (T06: ready-to-spec -> spec-awaiting-human) ---
    // The Refine Sub-agent writes the spec file; the Orchestrator validates the
    // claim against the file before accepting the T06 envelope.
    const refineEnvelopeResult = refineEnvelope("2026-09-16T00:00:02Z");
    const refineAnalysis = refineEnvelopeResult.refine_analysis;
    assert.ok(refineAnalysis !== null, "refine envelope must carry refine_analysis");
    writeFileSync(join(dir, refineAnalysis.spec_path), buildSpecFileContent(), "utf8");
    const parsedSpec = parseRefineSpec(buildSpecFileContent());
    assert.equal(parsedSpec.ok, true, "the stub spec file must parse");
    if (parsedSpec.ok) {
      assert.ok(
        specMetadataMatches(refineAnalysis, parsedSpec.spec),
        "the claimed refine_analysis must match the spec file on disk",
      );
    }
    const refine = await applyTransition(
      ticketPath,
      refineEnvelopeResult,
      "ready-to-spec",
      ORCHESTRATOR,
      "2026-09-16T00:00:02Z",
    );
    assert.equal(refine.transitionId, "T06");
    assert.equal(refine.toState, "spec-awaiting-human");

    // --- Human gate 1: refinement approval (T08: spec-awaiting-human -> ready-to-implement) ---
    const refineApproval = await applyTransition(
      ticketPath,
      refinementApprovalEnvelope("2026-09-16T00:00:03Z"),
      "spec-awaiting-human",
      HUMAN_APPROVER,
      "2026-09-16T00:00:03Z",
    );
    assert.equal(refineApproval.transitionId, "T08");
    assert.equal(refineApproval.toState, "ready-to-implement");
    assert.equal(refineApproval.event.actor_type, "human");

    // --- Sub-agent 3: Implement (T11: ready-to-implement -> ready-for-ci) ---
    const implement = await applyTransition(
      ticketPath,
      implementEnvelope("2026-09-16T00:00:04Z"),
      "ready-to-implement",
      ORCHESTRATOR,
      "2026-09-16T00:00:04Z",
    );
    assert.equal(implement.transitionId, "T11");
    assert.equal(implement.toState, "ready-for-ci");
    assert.match(implement.event.reason, new RegExp(`commit: ${IMPLEMENT_COMMIT}`));

    // --- Inline CI (T13: ready-for-ci -> ready-for-review) ---
    const ci = await applyTransition(
      ticketPath,
      ciPassEnvelope("2026-09-16T00:00:05Z"),
      "ready-for-ci",
      ORCHESTRATOR,
      "2026-09-16T00:00:05Z",
    );
    assert.equal(ci.transitionId, "T13");
    assert.equal(ci.toState, "ready-for-review");

    // --- Sub-agent 4: Review (T18: ready-for-review -> ready-for-verify) ---
    const review = await applyTransition(
      ticketPath,
      reviewEnvelope("2026-09-16T00:00:06Z"),
      "ready-for-review",
      ORCHESTRATOR,
      "2026-09-16T00:00:06Z",
    );
    assert.equal(review.transitionId, "T18");
    assert.equal(review.toState, "ready-for-verify");

    // --- Sub-agent 5: Verify (T20: ready-for-verify -> awaiting-human-decision) ---
    const verify = await applyTransition(
      ticketPath,
      verifyEnvelope("2026-09-16T00:00:07Z"),
      "ready-for-verify",
      ORCHESTRATOR,
      "2026-09-16T00:00:07Z",
    );
    assert.equal(verify.transitionId, "T20");
    assert.equal(verify.toState, "awaiting-human-decision");

    // --- Human gate 2: merge approval (T26: awaiting-human-decision -> ready-to-merge) ---
    const mergeApproval = await applyTransition(
      ticketPath,
      mergeApprovalEnvelope("2026-09-16T00:00:08Z"),
      "awaiting-human-decision",
      HUMAN_APPROVER,
      "2026-09-16T00:00:08Z",
    );
    assert.equal(mergeApproval.transitionId, "T26");
    assert.equal(mergeApproval.toState, "ready-to-merge");
    assert.equal(mergeApproval.event.actor_type, "human");

    // --- Sub-agent 6: Merge (T28: ready-to-merge -> done) ---
    const merge = await applyTransition(
      ticketPath,
      mergeEnvelope("2026-09-16T00:00:09Z"),
      "ready-to-merge",
      ORCHESTRATOR,
      "2026-09-16T00:00:09Z",
    );
    assert.equal(merge.transitionId, "T28");
    assert.equal(merge.toState, "done");

    // --- The v0 acceptance: a done ticket with a complete, valid audit history ---
    const done = await readTicket(ticketPath);
    assert.equal(done.status, "done");
    assert.equal(done.auditEvents.length, 9);
    assert.deepEqual(
      done.auditEvents.map((e) => e.transition_id),
      ["T02", "T06", "T08", "T11", "T13", "T18", "T20", "T26", "T28"],
      "the audit history must cover every transition in order",
    );
    assert.deepEqual(
      done.auditEvents.map((e) => e.from_state),
      [
        "needs-triage",
        "ready-to-spec",
        "spec-awaiting-human",
        "ready-to-implement",
        "ready-for-ci",
        "ready-for-review",
        "ready-for-verify",
        "awaiting-human-decision",
        "ready-to-merge",
      ],
    );
    assert.deepEqual(
      done.auditEvents.map((e) => e.to_state),
      [
        "ready-to-spec",
        "spec-awaiting-human",
        "ready-to-implement",
        "ready-for-ci",
        "ready-for-review",
        "ready-for-verify",
        "awaiting-human-decision",
        "ready-to-merge",
        "done",
      ],
    );
    assertTicketConsistent(done);

    // Both human gates are real: the refinement and merge approvals were
    // recorded by a human actor, and their evidence references the approval
    // artifacts the gate machinery required.
    assert.equal(done.auditEvents[2]?.actor_type, "human");
    assert.equal(done.auditEvents[7]?.actor_type, "human");
    assert.equal(done.auditEvents[2]?.evidence_refs[0]?.artifact_id, "artifact-approval-refine-1");
    assert.equal(done.auditEvents[7]?.evidence_refs[0]?.artifact_id, "artifact-approval-merge-1");

    await assertNoWorkflowResidue(ticketPath);
  } finally {
    cleanup();
  }
});

test("smoke: the refinement approval gate cannot be bypassed", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    // A ticket parked at the refinement gate with no history.
    const ticketPath = ticketPathIn(dir);
    mkdirSync(join(dir, ".scratch", "dsf-v0", "issues"), { recursive: true });
    writeFileSync(
      ticketPath,
      "Status: spec-awaiting-human\n\n# bypass\n\n## Audit\n",
      "utf8",
    );

    // Same from->to as T08, but the human decision is missing: no `approval`
    // artifact and no `refine_approval` block.
    await assertGateBypassRejected(
      ticketPath,
      implementEnvelope("2026-09-16T00:00:05Z"),
      { refine_approval: null, implement_analysis: null },
      "spec-awaiting-human",
      "ready-to-implement",
      "2026-09-16T00:00:05Z",
    );
  } finally {
    cleanup();
  }
});

test("smoke: the merge approval gate cannot be bypassed", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = ticketPathIn(dir);
    mkdirSync(join(dir, ".scratch", "dsf-v0", "issues"), { recursive: true });
    writeFileSync(
      ticketPath,
      "Status: awaiting-human-decision\n\n# bypass\n\n## Audit\n",
      "utf8",
    );

    // Same from->to as T26, but no approval evidence and no merge approval.
    await assertGateBypassRejected(
      ticketPath,
      mergeEnvelope("2026-09-16T00:00:09Z"),
      { merge_analysis: null },
      "awaiting-human-decision",
      "ready-to-merge",
      "2026-09-16T00:00:09Z",
    );
  } finally {
    cleanup();
  }
});