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
import { decideTransition } from "../lib/orchestrator-decide.ts";
import type { FlattenedEnvelope } from "../lib/engine/envelope.ts";
import {
  buildTriageAnalysis,
  buildTriageClassification,
  buildTriageDuplicateAnalysis,
} from "../lib/triage-analysis.ts";
import { detectDuplicates } from "../lib/triage-duplicate-detection.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-triage-smoke-"));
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
    ticket_id: ".scratch/l3sf-v0/issues/04-triage-sub-agent.md",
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

const TRIAGE_TICKET_BODY = `# 04: Triage Sub-agent

**What to build:** An incoming user request is dispatched to the Triage Sub-agent, which classifies the request and emits a duplicate_analysis block.

**Blocked by:** 03
`;

test("smoke: Triage accepts a request and lands at ready-to-spec (T02) with full audit history", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = join(dir, "04-triage-sub-agent.md");
    writeFileSync(
      ticketPath,
      "Status: needs-triage\n\n" + TRIAGE_TICKET_BODY + "## Audit\n",
      "utf8",
    );

    const initial = await readTicket(ticketPath);
    assert.equal(initial.status, "needs-triage");

    const triageAnalysis = buildTriageAnalysis({
      classification: buildTriageClassification({
        work_type: "feature",
        urgency: "medium",
        impact: "medium",
        dependencies: ["lib/state-machine.ts"],
        risks: [],
      }),
      duplicate_analysis: buildTriageDuplicateAnalysis({
        similarity_reason: "no similar tickets found",
        recommended_action: "continue_investigation",
      }),
      body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
    });

    const triageResult = makeAgentResult({
      operation_id: "op-triage-001",
      agent: "l3sf-triage",
      proposed_state: "ready-to-spec",
      current_state_observed: "needs-triage",
      reason: "request is valid, in scope, and ready for specification",
      created_at: "2025-01-01T00:00:01Z",
      triage_analysis: triageAnalysis,
    });

    const decision = decideTransition({
      ticket: initial,
      agentResult: triageResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:01Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T02");

    await withTicketLock(ticketPath, async () => {
      await writeTicketAtomically(ticketPath, decision.newDraft);
    });

    const after = await readTicket(ticketPath);
    assert.equal(after.status, "ready-to-spec");
    assert.equal(after.auditEvents.length, 1);
    assert.equal(after.auditEvents[0]?.event_type, "transition");
    assert.equal(after.auditEvents[0]?.transition_id, "T02");
    assert.equal(after.auditEvents[0]?.from_state, "needs-triage");
    assert.equal(after.auditEvents[0]?.to_state, "ready-to-spec");
    assert.equal(after.auditEvents[0]?.reason, triageResult.reason);
  } finally {
    cleanup();
  }
});

test("smoke: Triage requests more information and lands at needs-info (T01) with full audit history", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = join(dir, "04-triage-sub-agent.md");
    writeFileSync(
      ticketPath,
      "Status: needs-triage\n\n" + TRIAGE_TICKET_BODY + "## Audit\n",
      "utf8",
    );

    const initial = await readTicket(ticketPath);

    const triageAnalysis = buildTriageAnalysis({
      classification: buildTriageClassification({
        work_type: "feature",
        urgency: "medium",
        impact: "low",
      }),
      duplicate_analysis: buildTriageDuplicateAnalysis({
        similarity_reason: "unable to assess without more context",
        recommended_action: "continue_investigation",
      }),
      body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
    });

    const triageResult = makeAgentResult({
      operation_id: "op-triage-002",
      agent: "l3sf-triage",
      proposed_state: "needs-info",
      current_state_observed: "needs-triage",
      reason: "missing acceptance criteria; cannot classify impact",
      created_at: "2025-01-01T00:00:02Z",
      triage_analysis: triageAnalysis,
    });

    const decision = decideTransition({
      ticket: initial,
      agentResult: triageResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:02Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T01");

    await withTicketLock(ticketPath, async () => {
      await writeTicketAtomically(ticketPath, decision.newDraft);
    });

    const after = await readTicket(ticketPath);
    assert.equal(after.status, "needs-info");
    assert.equal(after.auditEvents[0]?.transition_id, "T01");
    assert.equal(after.auditEvents[0]?.from_state, "needs-triage");
    assert.equal(after.auditEvents[0]?.to_state, "needs-info");
  } finally {
    cleanup();
  }
});

test("smoke: Triage closes a duplicate and lands at wontfix (T03) with the related ticket recorded", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = join(dir, "04-triage-sub-agent.md");
    writeFileSync(
      ticketPath,
      "Status: needs-triage\n\n" + TRIAGE_TICKET_BODY + "## Audit\n",
      "utf8",
    );

    const initial = await readTicket(ticketPath);

    const triageAnalysis = buildTriageAnalysis({
      classification: buildTriageClassification({
        work_type: "feature",
        urgency: "low",
        impact: "low",
      }),
      duplicate_analysis: buildTriageDuplicateAnalysis({
        is_duplicate: true,
        candidate_ticket_ids: [".scratch/l3sf-v0/issues/03-other.md"],
        similarity_reason: "near-identical request to 03-other.md",
        recommended_action: "close_as_duplicate",
      }),
      body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
    });

    const triageResult = makeAgentResult({
      operation_id: "op-triage-003",
      agent: "l3sf-triage",
      proposed_state: "wontfix",
      current_state_observed: "needs-triage",
      reason: "Closing as duplicate of 03-other.md; same root cause already in flight.",
      created_at: "2025-01-01T00:00:03Z",
      triage_analysis: triageAnalysis,
    });

    const decision = decideTransition({
      ticket: initial,
      agentResult: triageResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:03Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T03");

    await withTicketLock(ticketPath, async () => {
      await writeTicketAtomically(ticketPath, decision.newDraft);
    });

    const after = await readTicket(ticketPath);
    assert.equal(after.status, "wontfix");
    assert.equal(after.auditEvents[0]?.transition_id, "T03");
    assert.equal(after.auditEvents[0]?.from_state, "needs-triage");
    assert.equal(after.auditEvents[0]?.to_state, "wontfix");
    assert.match(
      after.auditEvents[0]?.reason ?? "",
      /03-other\.md/,
      "audit event must record the related ticket",
    );
  } finally {
    cleanup();
  }
});

test("smoke: Triage's heuristic detects a duplicate when the new request matches an existing ticket", () => {
  resetCounter();
  const existing = [
    {
      id: "01-ci-step.md",
      body:
        "Add a CI step that runs pytest on every push and uploads coverage " +
        "reports to codecov. The job should fail if coverage drops below 80%.",
    },
    {
      id: "02-billing-refactor.md",
      body:
        "Refactor the billing module to use a strategy pattern for tax calculation. " +
        "Each tax rule becomes a separate strategy implementation.",
    },
  ];
  const duplicate = detectDuplicates(
    "Add a CI step that runs pytest on every push and uploads coverage reports.",
    existing,
  );
  assert.equal(duplicate.is_duplicate, true);
  assert.deepEqual(duplicate.candidate_ticket_ids, ["01-ci-step.md"]);
  assert.equal(duplicate.recommended_action, "close_as_duplicate");
  assert.match(duplicate.similarity_reason, /01-ci-step\.md/);
});

test("smoke: Triage heuristic returns no duplicate when the request is novel", () => {
  resetCounter();
  const existing = [
    {
      id: "01-ci-step.md",
      body:
        "Add a CI step that runs pytest on every push and uploads coverage " +
        "reports to codecov.",
    },
  ];
  const novel = detectDuplicates(
    "Document the onboarding flow for new engineers joining the platform team.",
    existing,
  );
  assert.equal(novel.is_duplicate, false);
  assert.deepEqual(novel.candidate_ticket_ids, []);
  assert.equal(novel.recommended_action, "continue_investigation");
});

test("smoke: Triage attempt to close as duplicate without candidate_ticket_ids is rejected (orchestrator guard)", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = join(dir, "04-triage-sub-agent.md");
    writeFileSync(
      ticketPath,
      "Status: needs-triage\n\n" + TRIAGE_TICKET_BODY + "## Audit\n",
      "utf8",
    );
    mkdirSync(join(dir, ".scratch", "l3sf-v0", "issues"), { recursive: true });

    const initial = await readTicket(ticketPath);
    assert.equal(initial.status, "needs-triage");

    const triageAnalysis = buildTriageAnalysis({
      classification: buildTriageClassification({
        work_type: "feature",
        urgency: "low",
        impact: "low",
      }),
      duplicate_analysis: buildTriageDuplicateAnalysis({
        is_duplicate: true,
        candidate_ticket_ids: [],
        similarity_reason: "I forgot to record the candidate.",
        recommended_action: "close_as_duplicate",
      }),
      body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
    });

    const triageResult = makeAgentResult({
      operation_id: "op-triage-bad",
      agent: "l3sf-triage",
      proposed_state: "wontfix",
      current_state_observed: "needs-triage",
      reason: "looks like a duplicate but I forgot to record which one",
      created_at: "2025-01-01T00:00:04Z",
      triage_analysis: triageAnalysis,
    });

    const decision = decideTransition({
      ticket: initial,
      agentResult: triageResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:04Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "rejection");
    if (decision.kind !== "rejection") return;
    assert.match(decision.reason, /candidate_ticket_ids/);
    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must not be created for a rejected dispatch");
  } finally {
    cleanup();
  }
});

test("smoke: Triage dispatch through audit append-only invariant — ticket file never has a stranded .tmp or .lock", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = join(dir, "04-triage-sub-agent.md");
    writeFileSync(
      ticketPath,
      "Status: needs-triage\n\n" + TRIAGE_TICKET_BODY + "## Audit\n",
      "utf8",
    );

    const initial = await readTicket(ticketPath);
    const triageAnalysis = buildTriageAnalysis({
      classification: buildTriageClassification({
        work_type: "feature",
        urgency: "medium",
        impact: "medium",
      }),
      duplicate_analysis: buildTriageDuplicateAnalysis({
        similarity_reason: "no similar tickets found",
        recommended_action: "continue_investigation",
      }),
      body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
    });

    const triageResult = makeAgentResult({
      operation_id: "op-triage-cleanup",
      agent: "l3sf-triage",
      proposed_state: "ready-to-spec",
      current_state_observed: "needs-triage",
      reason: "request accepted",
      created_at: "2025-01-01T00:00:05Z",
      triage_analysis: triageAnalysis,
    });

    const decision = decideTransition({
      ticket: initial,
      agentResult: triageResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:05Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;

    await withTicketLock(ticketPath, async () => {
      await writeTicketAtomically(ticketPath, decision.newDraft);
    });

    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
    assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");

    const after = await readTicket(ticketPath);
    assert.equal(after.status, "ready-to-spec");
    assert.equal(after.auditEvents.length, 1);
  } finally {
    cleanup();
  }
});