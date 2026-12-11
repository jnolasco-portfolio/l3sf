import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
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
  SPEC_ELEMENTS,
  SPEC_SECTION_HEADINGS,
  buildRefineAnalysis,
  buildRefineApproval,
} from "../lib/refine-analysis.ts";
import {
  parseRefineSpec,
  specMetadataMatches,
} from "../lib/refine-spec.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-refine-smoke-"));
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
    ticket_id: ".scratch/l3sf-v0/issues/05-refine-sub-agent.md",
    agent: "l3sf-refine",
    status: "succeeded",
    proposed_state: null,
    current_state_observed: "ready-to-spec",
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

const REFINE_TICKET_BODY = `# 05: Refine Sub-agent

**What to build:** A ready-to-spec ticket is dispatched to the Refine Sub-agent, which produces a durable specification.
`;

// A spec document that satisfies the whole template: frontmatter with
// spec_version + acceptance_criteria_version and every `##` section heading.
function buildSpecContent(specVersion: string, acVersion: string): string {
  const sections = SPEC_ELEMENTS.map((element) => {
    const heading = SPEC_SECTION_HEADINGS[element];
    const body =
      element === "testable_acceptance_criteria"
        ? `- AC-001 Given the demo, when refined, then the spec carries a version.\n- AC-002 Given the demo, when approved, then the ticket reaches ready-to-implement.`
        : `Content under ${heading}.`;
    return `## ${heading}\n\n${body}\n`;
  }).join("\n");
  return (
    `---\nspec_version: "${specVersion}"\n` +
    `acceptance_criteria_version: "${acVersion}"\n---\n\n` +
    `# Demo Feature\n\nIntro.\n\n${sections}\n`
  );
}

function ticketPathIn(dir: string): string {
  return join(dir, ".scratch", "l3sf-v0", "issues", "05-refine-sub-agent.md");
}

function specPathIn(dir: string): string {
  return join(dir, ".scratch", "l3sf-v0", "spec.md");
}

async function recordDecision(
  path: string,
  decision: ReturnType<typeof decideTransition>,
): Promise<void> {
  assert.equal(decision.kind, "transition", `expected transition: ${decision.kind === "rejection" ? decision.reason : ""}`);
  if (decision.kind !== "transition") return;
  await withTicketLock(path, async () => {
    await writeTicketAtomically(path, decision.newDraft);
  });
}

// Seeding a ticket at `ready-to-spec` with a T02 audit event already recorded,
// as if Triage had accepted it, so the audit chain is complete.
async function seedReadyToSpec(path: string): Promise<void> {
  const triageResult = makeAgentResult({
    operation_id: "op-triage-seed",
    agent: "l3sf-triage",
    proposed_state: "ready-to-spec",
    current_state_observed: "needs-triage",
    reason: "request accepted for specification",
    created_at: "2025-01-01T00:00:00Z",
    triage_analysis: {
      classification: { work_type: "feature", urgency: "medium", impact: "medium", dependencies: [], risks: [] },
      duplicate_analysis: { is_duplicate: false, candidate_ticket_ids: [], similarity_reason: "valid request", recommended_action: "continue_investigation" },
      body_quote: "A ready-to-spec ticket is dispatched to the Refine Sub-agent",
    },
  });
  const initial = await readTicket(path);
  const decision = decideTransition({
    ticket: initial,
    agentResult: triageResult,
    actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
    timestamp: "2025-01-01T00:00:00Z",
    generateEventId: nextEventId,
  });
  await recordDecision(path, decision);
}

test("smoke: ready-to-spec -> spec written -> spec-awaiting-human -> human approval -> ready-to-implement with full audit chain", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = ticketPathIn(dir);
    mkdirSync(join(dir, ".scratch", "l3sf-v0", "issues"), { recursive: true });
    writeFileSync(
      ticketPath,
      "Status: needs-triage\n\n" + REFINE_TICKET_BODY + "## Audit\n",
      "utf8",
    );

    // Triage already accepted: land at ready-to-spec.
    await seedReadyToSpec(ticketPath);
    let ticket = await readTicket(ticketPath);
    assert.equal(ticket.status, "ready-to-spec");

    // --- Refine writes the spec file and proposes spec-awaiting-human (T06) ---
    const specVersion = "1.0.0";
    const acVersion = "1.1.0";
    const specContent = buildSpecContent(specVersion, acVersion);
    const specFile = specPathIn(dir);
    mkdirSync(join(dir, ".scratch", "l3sf-v0"), { recursive: true });
    writeFileSync(specFile, specContent, "utf8");

    const refineAnalysis = buildRefineAnalysis({
      spec_path: ".scratch/l3sf-v0/spec.md",
      spec_version: specVersion,
      acceptance_criteria_version: acVersion,
    });

    // The Orchestrator reads the claimed file and confirms it matches the
    // envelope before dispatching the decision.
    const parsedSpec = parseRefineSpec(readFileSync(specFile, "utf8"));
    assert.equal(parsedSpec.ok, true);
    if (!parsedSpec.ok) return;
    assert.equal(specMetadataMatches(refineAnalysis, parsedSpec.spec), true);

    const refineResult = makeAgentResult({
      operation_id: "op-refine-001",
      agent: "l3sf-refine",
      status: "succeeded",
      proposed_state: "spec-awaiting-human",
      current_state_observed: "ready-to-spec",
      reason: "spec 1.0.0 / ac 1.1.0 produced",
      output_artifacts: [
        {
          artifact_id: "spec-artifact-1",
          type: "specification",
          uri: "file:///.scratch/l3sf-v0/spec.md",
          content_sha256: "abc",
          created_at: "2025-01-01T00:00:02Z",
        },
      ],
      evidence_refs: [{ artifact_id: "spec-artifact-1" }],
      created_at: "2025-01-01T00:00:02Z",
      refine_analysis: refineAnalysis,
    });

    const refineDecision = decideTransition({
      ticket,
      agentResult: refineResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:02Z",
      generateEventId: nextEventId,
    });
    assert.equal(refineDecision.kind, "transition", `refine dispatch: ${refineDecision.kind === "rejection" ? refineDecision.reason : ""}`);
    if (refineDecision.kind !== "transition") return;
    assert.equal(refineDecision.transitionId, "T06");
    await recordDecision(ticketPath, refineDecision);

    ticket = await readTicket(ticketPath);
    assert.equal(ticket.status, "spec-awaiting-human");
    assert.equal(ticket.auditEvents.length, 2);
    assert.deepEqual(
      ticket.auditEvents.map((e) => e.transition_id),
      ["T02", "T06"],
    );
    assert.equal(ticket.auditEvents[1]?.from_state, "ready-to-spec");
    assert.equal(ticket.auditEvents[1]?.to_state, "spec-awaiting-human");

    // --- Human approves refinement via the Orchestrator (T08) ---
    const approvalArtifact = {
      artifact_id: "approval-human-1",
      type: "approval" as const,
      uri: "file:///human-decision.json",
      content_sha256: "def",
      created_at: "2025-01-01T00:00:03Z",
    };
    const approvalResult = makeAgentResult({
      operation_id: "op-human-001",
      agent: "human-approver",
      status: "succeeded",
      proposed_state: "ready-to-implement",
      current_state_observed: "spec-awaiting-human",
      reason: "Human approved refinement",
      output_artifacts: [approvalArtifact],
      evidence_refs: [{ artifact_id: "approval-human-1" }],
      created_at: "2025-01-01T00:00:03Z",
      refine_approval: buildRefineApproval({
        decision: "approve_refinement",
        spec_version: specVersion,
        acceptance_criteria_version: acVersion,
        rationale: `approved spec ${specVersion} with acceptance criteria ${acVersion}`,
      }),
    });

    const approvalDecision = decideTransition({
      ticket,
      agentResult: approvalResult,
      actor: { actorType: "human", actorId: "human-maintainer" },
      timestamp: "2025-01-01T00:00:03Z",
      generateEventId: nextEventId,
    });
    assert.equal(approvalDecision.kind, "transition", `human gate: ${approvalDecision.kind === "rejection" ? approvalDecision.reason : ""}`);
    if (approvalDecision.kind !== "transition") return;
    assert.equal(approvalDecision.transitionId, "T08");
    await recordDecision(ticketPath, approvalDecision);

    ticket = await readTicket(ticketPath);
    assert.equal(ticket.status, "ready-to-implement");
    assert.deepEqual(
      ticket.auditEvents.map((e) => e.transition_id),
      ["T02", "T06", "T08"],
    );
    const approveEvent = ticket.auditEvents[2];
    assert.equal(approveEvent?.event_type, "transition");
    assert.equal(approveEvent?.actor_type, "human");
    assert.match(approveEvent?.reason ?? "", /Human approved refinement/);
    assert.match(approveEvent?.reason ?? "", /spec 1\.0\.0/);
    assert.match(approveEvent?.reason ?? "", /acceptance criteria 1\.1\.0/);

    // No stranded .tmp or .lock files.
    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
    assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");
  } finally {
    cleanup();
  }
});

test("smoke: human request_changes returns the ticket to ready-to-spec (T09)", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = ticketPathIn(dir);
    mkdirSync(join(dir, ".scratch", "l3sf-v0", "issues"), { recursive: true });
    writeFileSync(
      ticketPath,
      "Status: spec-awaiting-human\n\n" + REFINE_TICKET_BODY + "## Audit\n",
      "utf8",
    );

    const initial = await readTicket(ticketPath);
    assert.equal(initial.status, "spec-awaiting-human");

    const decisionArtifact = {
      artifact_id: "decision-human-1",
      type: "approval" as const,
      uri: "file:///human-decision.json",
      content_sha256: "def",
      created_at: "2025-01-01T00:00:01Z",
    };
    const requestChangesResult = makeAgentResult({
      operation_id: "op-human-002",
      agent: "human-approver",
      status: "succeeded",
      proposed_state: "ready-to-spec",
      current_state_observed: "spec-awaiting-human",
      reason: "Human requested changes to the spec",
      output_artifacts: [decisionArtifact],
      evidence_refs: [{ artifact_id: "decision-human-1" }],
      created_at: "2025-01-01T00:00:01Z",
      refine_approval: buildRefineApproval({
        decision: "request_changes",
        spec_version: "1.0.0",
        acceptance_criteria_version: "1.0.0",
        rationale: "AC-001 threshold must be explicit",
      }),
    });

    const decision = decideTransition({
      ticket: initial,
      agentResult: requestChangesResult,
      actor: { actorType: "human", actorId: "human-maintainer" },
      timestamp: "2025-01-01T00:00:01Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T09");

    await recordDecision(ticketPath, decision);
    const after = await readTicket(ticketPath);
    assert.equal(after.status, "ready-to-spec");
    assert.equal(after.auditEvents[0]?.transition_id, "T09");
    assert.equal(after.auditEvents[0]?.from_state, "spec-awaiting-human");
    assert.equal(after.auditEvents[0]?.to_state, "ready-to-spec");
  } finally {
    cleanup();
  }
});

test("smoke: Refine cannot build an honest spec and proposes needs-info (T07)", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = ticketPathIn(dir);
    mkdirSync(join(dir, ".scratch", "l3sf-v0", "issues"), { recursive: true });
    writeFileSync(
      ticketPath,
      "Status: ready-to-spec\n\n" + REFINE_TICKET_BODY + "## Audit\n",
      "utf8",
    );

    const initial = await readTicket(ticketPath);
    assert.equal(initial.status, "ready-to-spec");

    const refineResult = makeAgentResult({
      operation_id: "op-refine-info",
      agent: "l3sf-refine",
      status: "succeeded",
      proposed_state: "needs-info",
      current_state_observed: "ready-to-spec",
      reason: "Cannot produce an honest spec without the target runtime details",
      warnings: ["deployment environment is unspecified"],
      created_at: "2025-01-01T00:00:01Z",
    });

    const decision = decideTransition({
      ticket: initial,
      agentResult: refineResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:01Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition", decision.kind === "rejection" ? decision.reason : "");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T07");

    await recordDecision(ticketPath, decision);
    const after = await readTicket(ticketPath);
    assert.equal(after.status, "needs-info");
    assert.equal(after.auditEvents[0]?.transition_id, "T07");
    assert.equal(after.auditEvents[0]?.from_state, "ready-to-spec");
    assert.equal(after.auditEvents[0]?.to_state, "needs-info");
  } finally {
    cleanup();
  }
});

test("smoke: Refine proposing T06 without refine_analysis is rejected and leaves Spec unchanged", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = ticketPathIn(dir);
    mkdirSync(join(dir, ".scratch", "l3sf-v0", "issues"), { recursive: true });
    writeFileSync(
      ticketPath,
      "Status: ready-to-spec\n\n" + REFINE_TICKET_BODY + "## Audit\n",
      "utf8",
    );

    const initial = await readTicket(ticketPath);
    assert.equal(initial.status, "ready-to-spec");

    const refineResult = makeAgentResult({
      operation_id: "op-refine-bad",
      status: "succeeded",
      proposed_state: "spec-awaiting-human",
      current_state_observed: "ready-to-spec",
      reason: "I forgot to describe the spec",
      output_artifacts: [
        {
          artifact_id: "spec-artifact-bad",
          type: "specification",
          uri: "file:///.scratch/l3sf-v0/spec.md",
          content_sha256: "abc",
          created_at: "2025-01-01T00:00:01Z",
        },
      ],
      evidence_refs: [{ artifact_id: "spec-artifact-bad" }],
      refine_analysis: null,
    });

    const decision = decideTransition({
      ticket: initial,
      agentResult: refineResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:01Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "rejection");
    if (decision.kind !== "rejection") return;
    assert.match(decision.reason, /refine_analysis/);

    const { appendAuditEventToTicket } = await import("../lib/ticket-file.ts");
    await appendAuditEventToTicket(ticketPath, decision.auditEvent);

    const after = await readTicket(ticketPath);
    assert.equal(after.status, "ready-to-spec", "rejection must not change Status");
    assert.equal(after.auditEvents.length, 1);
    assert.equal(after.auditEvents[0]?.event_type, "rejection");
    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must not be created for a rejected dispatch");
  } finally {
    cleanup();
  }
});