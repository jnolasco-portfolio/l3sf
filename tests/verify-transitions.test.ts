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
  buildAcceptanceCriterionResult,
  buildVerificationAnalysis,
  buildVerificationEnvironment,
  type AcceptanceCriterionResult,
  type VerificationAnalysis,
  type VerificationEnvironment,
} from "../lib/verify-analysis.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsf-verify-smoke-"));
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

const VERIFY_TICKET_ID = ".scratch/dsf-v0/issues/08-verify-sub-agent.md";

function makeAgentResult(overrides: Partial<FlattenedEnvelope> = {}): FlattenedEnvelope {
  return {
    operation_id: "op-default",
    ticket_id: VERIFY_TICKET_ID,
    agent: "dsf-verify",
    status: "succeeded",
    proposed_state: null,
    current_state_observed: "ready-for-verify",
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

// The T11 audit event the verify step's exact-commit pin reads. The commit it
// binds (`abc1234`) is the tree the Verify Sub-agent must validate, so every
// guard-rejection fixture and smoke ticket roots verification at commit
// `abc1234` unless a test deliberately changes one side.
function t11Event(): AuditEvent {
  return {
    event_id: "evt-t11",
    ticket_id: VERIFY_TICKET_ID,
    event_type: "transition",
    transition_id: "T11",
    from_state: "ready-to-implement",
    to_state: "ready-for-ci",
    actor_type: "orchestrator",
    actor_id: "dsf-orchestrator",
    operation_id: "op-t11",
    reason:
      "implemented AC-001 [commit: abc1234; spec 1.0.0; acceptance criteria 1.1.0]",
    evidence_refs: [],
    timestamp: "2025-01-01T00:00:00Z",
  };
}

function t11AuditLine(): string {
  return JSON.stringify(t11Event());
}

const TICKET_BODY = `# 08: Verify Sub-agent

**What to build:** A ready-for-verify ticket is dispatched to the Verify Sub-agent, which runs the acceptance criteria against the exact reviewed commit and emits a per-criterion verdict plus a verification_result.

- [ ] AC-001: Run the test suite and confirm all tests pass.
- [ ] AC-002: Confirm the build artifact is generated.
`;

function ticketPathIn(dir: string): string {
  return join(dir, ".scratch", "dsf-v0", "issues", "08-verify-sub-agent.md");
}

function verificationArtifact(id = "verification-1"): OutputArtifact {
  return {
    artifact_id: id,
    type: "verification",
    uri: "file:///.scratch/dsf-v0/verifications/08-verify-sub-agent/verification.txt",
    content_sha256: "abc",
    created_at: "2025-01-01T00:00:01Z",
  };
}

function makeCriterion(
  overrides: Partial<AcceptanceCriterionResult> = {},
): AcceptanceCriterionResult {
  return buildAcceptanceCriterionResult({
    criterion_id: "AC-001",
    status: "passed",
    evidence_refs: [{ artifact_id: "verification-1" }],
    notes: "verified via npm run test",
    ...overrides,
  });
}

function makeEnvironment(
  overrides: Partial<VerificationEnvironment> = {},
): VerificationEnvironment {
  return buildVerificationEnvironment({
    operating_system: "linux",
    runtime_versions: { node: "v22.20.3", npm: "10.8.2" },
    dependency_lock_hash: null,
    ...overrides,
  });
}

function makeVerification(
  overrides: Partial<VerificationAnalysis> = {},
): VerificationAnalysis {
  const baseResults = [makeCriterion(), makeCriterion({ criterion_id: "AC-002" })];
  // When overrides explicitly sets acceptance_criteria_results, honor it
  // (tests may want exactly 1 criterion for targeted rejection testing).
  const results = overrides.acceptance_criteria_results !== undefined
    ? overrides.acceptance_criteria_results
    : baseResults;
  return buildVerificationAnalysis({
    commit_sha: "abc1234",
    acceptance_criteria_results: results,
    commands_run: ["npm run test"],
    environment: makeEnvironment(),
    result: "passed",
    ...overrides,
    acceptance_criteria_results: results,
  });
}

// For tests that need exactly N criteria (e.g., testing rejection when count mismatches)
function makeVerificationN(n: number, overrides: Partial<VerificationAnalysis> = {}): VerificationAnalysis {
  const results = Array.from({ length: n }, (_, i) =>
    makeCriterion({ criterion_id: `AC-${String(i + 1).padStart(3, "0")}` }),
  );
  return buildVerificationAnalysis({
    commit_sha: "abc1234",
    acceptance_criteria_results: results,
    commands_run: ["npm run test"],
    environment: makeEnvironment(),
    result: "passed",
    ...overrides,
    acceptance_criteria_results: results,
  });
}

function inputs(overrides: Partial<DecideInputs>): DecideInputs {
  return {
    ticket: {
      filePath: VERIFY_TICKET_ID,
      status: "ready-for-verify",
      preamble: "",
      body: TICKET_BODY,
      auditEvents: [t11Event()],
      evidenceSha: null,
      evidenceRecordedAt: null,
    },
    agentResult: makeAgentResult(),
    actor: { actorType: "orchestrator", actorId: "dsf-orchestrator" },
    timestamp: "2025-01-01T00:00:01Z",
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

function createVerifyTicket(dir: string): string {
  const ticketPath = ticketPathIn(dir);
  mkdirSync(join(dir, ".scratch", "dsf-v0", "issues"), { recursive: true });
  writeFileSync(
    ticketPath,
    "Status: ready-for-verify\n\n" + TICKET_BODY + "## Audit\n" + t11AuditLine() + "\n",
    "utf8",
  );
  return ticketPath;
}

// --- Smoke tests (the full pass/fail/blocked main paths, with file I/O) ---

test("smoke: ready-for-verify -> verification passes (T20) -> awaiting-human-decision with the verification artifact recorded", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = createVerifyTicket(dir);
    let ticket = await readTicket(ticketPath);
    assert.equal(ticket.status, "ready-for-verify");

    const artifact = verificationArtifact();
    const decision = decideTransition({
      ticket,
      agentResult: makeAgentResult({
        operation_id: "op-verify-001",
        status: "succeeded",
        proposed_state: "awaiting-human-decision",
        current_state_observed: "ready-for-verify",
        reason: "filled the acceptance criteria at commit abc1234",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "verification-1" }],
        created_at: "2025-01-01T00:00:01Z",
        verification_analysis: makeVerification(),
      }),
      actor: { actorType: "orchestrator", actorId: "dsf-orchestrator" },
      timestamp: "2025-01-01T00:00:01Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T20");
    assert.equal(decision.toState, "awaiting-human-decision");
    assert.match(decision.auditEvent.reason, /verification: passed/);
    assert.match(decision.auditEvent.reason, /criteria: AC-001=passed/);
    await recordDecision(ticketPath, decision);

    ticket = await readTicket(ticketPath);
    assert.equal(ticket.status, "awaiting-human-decision");
    assert.deepEqual(
      ticket.auditEvents.map((e) => e.transition_id),
      ["T11", "T20"],
    );

    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
    assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");
  } finally {
    cleanup();
  }
});

test("verify: the exact-commit pin accepts a full-length SHA with the audited 7-char prefix (same commit)", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = createVerifyTicket(dir);
    const ticket = await readTicket(ticketPath);

    const fullSha = "abc1234" + "0".repeat(33);
    const decision = decideTransition({
      ticket,
      agentResult: makeAgentResult({
        operation_id: "op-verify-prefix",
        status: "succeeded",
        proposed_state: "awaiting-human-decision",
        current_state_observed: "ready-for-verify",
        reason: "filled the acceptance criteria at commit abc1234",
        output_artifacts: [verificationArtifact()],
        evidence_refs: [{ artifact_id: "verification-1" }],
        created_at: "2025-01-01T00:00:02Z",
        verification_analysis: makeVerification({ commit_sha: fullSha }),
      }),
      actor: { actorType: "orchestrator", actorId: "dsf-orchestrator" },
      timestamp: "2025-01-01T00:00:02Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T20");
    assert.match(decision.auditEvent.reason, new RegExp(`commit ${fullSha}`));
  } finally {
    cleanup();
  }
});

test("smoke: ready-for-verify -> verification fails a criterion (T21) -> ready-to-implement with the failing criteria listed in ## Audit", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = createVerifyTicket(dir);
    const ticket = await readTicket(ticketPath);

    const artifact = verificationArtifact("verification-2");
    const decision = decideTransition({
      ticket,
      agentResult: makeAgentResult({
        operation_id: "op-verify-002",
        status: "failed",
        proposed_state: "ready-to-implement",
        current_state_observed: "ready-for-verify",
        reason: "one acceptance criterion is not satisfied at commit abc1234",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "verification-2" }],
        created_at: "2025-01-01T00:00:01Z",
        verification_analysis: makeVerification({
          result: "failed",
          acceptance_criteria_results: [
            makeCriterion({
              criterion_id: "AC-001",
              status: "passed",
              notes: "criterion one passed",
            }),
            makeCriterion({
              criterion_id: "AC-002",
              status: "failed",
              notes: "assertion 'max latency < 200ms' failed at 412ms",
            }),
          ],
        }),
      }),
      actor: { actorType: "orchestrator", actorId: "dsf-orchestrator" },
      timestamp: "2025-01-01T00:00:01Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T21");
    assert.equal(decision.toState, "ready-to-implement");

    // The failing criteria must be listed in the audit event's reason so the
    // ticket's ## Audit carries the failures themselves (ticket 08 item 10).
    assert.match(decision.auditEvent.reason, /verification: failed/);
    assert.match(decision.auditEvent.reason, /AC-002/);
    assert.match(decision.auditEvent.reason, /max latency < 200ms/);
    await recordDecision(ticketPath, decision);

    const after = await readTicket(ticketPath);
    assert.equal(after.status, "ready-to-implement");
    assert.deepEqual(
      after.auditEvents.map((e) => e.transition_id),
      ["T11", "T21"],
    );
    assert.match(after.auditEvents[1]?.reason ?? "", /AC-002/);
  } finally {
    cleanup();
  }
});

test("smoke: ready-for-verify -> verification blocked by the environment (T23) -> awaiting-human-decision with the unverified criteria listed", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = createVerifyTicket(dir);
    const ticket = await readTicket(ticketPath);

    const artifact = verificationArtifact("verification-3");
    const decision = decideTransition({
      ticket,
      agentResult: makeAgentResult({
        operation_id: "op-verify-003",
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        current_state_observed: "ready-for-verify",
        reason: "the test service could not start at commit abc1234",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "verification-3" }],
        created_at: "2025-01-01T00:00:01Z",
        verification_analysis: makeVerification({
          result: "blocked",
          acceptance_criteria_results: [
            makeCriterion({
              criterion_id: "AC-001",
              status: "passed",
              notes: "criterion one passed",
            }),
            makeCriterion({
              criterion_id: "AC-002",
              status: "blocked",
              notes: "test service could not start; no runtime available",
            }),
          ],
        }),
      }),
      actor: { actorType: "orchestrator", actorId: "dsf-orchestrator" },
      timestamp: "2025-01-01T00:00:01Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T23");
    assert.equal(decision.toState, "awaiting-human-decision");
    assert.match(decision.auditEvent.reason, /verification: blocked/);
    assert.match(decision.auditEvent.reason, /AC-002/);
    assert.match(decision.auditEvent.reason, /could not start/);
    await recordDecision(ticketPath, decision);

    const after = await readTicket(ticketPath);
    assert.equal(after.status, "awaiting-human-decision");
    assert.deepEqual(
      after.auditEvents.map((e) => e.transition_id),
      ["T11", "T23"],
    );
  } finally {
    cleanup();
  }
});

// --- Guard rejections (step 9h; no file I/O) ---

test("reject: T20 without verification_analysis is rejected", () => {
  resetCounter();
  const artifact = verificationArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "awaiting-human-decision",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "verification-1" }],
        verification_analysis: null,
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /verification_analysis/);
});

test("reject: verification targets a commit that is not the audit-trail implementation commit", () => {
  resetCounter();
  const artifact = verificationArtifact();
  // The audit pins commit `abc1234` (the T11 event); verification claiming a
  // different tree must be rejected so verification cannot be re-derived
  // against any other commit (ticket 08 items 7).
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "awaiting-human-decision",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "verification-1" }],
        verification_analysis: makeVerification({ commit_sha: "deadbeef" }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /## Audit/);
});

test("reject: T20 with a non-SHA commit_sha is rejected", () => {
  resetCounter();
  const artifact = verificationArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "awaiting-human-decision",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "verification-1" }],
        verification_analysis: makeVerification({ commit_sha: "not-a-sha" }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /commit_sha/);
});

test("reject: T20 whose verification result is not 'passed' is rejected", () => {
  resetCounter();
  const artifact = verificationArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "awaiting-human-decision",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "verification-1" }],
        verification_analysis: makeVerification({
          result: "failed",
          acceptance_criteria_results: [
            makeCriterion({ status: "failed" }),
            makeCriterion({ criterion_id: "AC-002", status: "passed" }),
          ],
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /'passed'/);
});

test("reject: T20 whose verification claims passed while a criterion is not_run is rejected", () => {
  resetCounter();
  const artifact = verificationArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "awaiting-human-decision",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "verification-1" }],
        verification_analysis: makeVerification({
          result: "passed",
          acceptance_criteria_results: [
            makeCriterion({ status: "not_run" }),
            makeCriterion({ criterion_id: "AC-002", status: "passed" }),
          ],
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /every acceptance criterion/);
});

test("reject: T20 from a failed agent is rejected (failing agents must not advance)", () => {
  resetCounter();
  const artifact = verificationArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "failed",
        proposed_state: "awaiting-human-decision",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "verification-1" }],
        verification_analysis: makeVerification(),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /must not advance|'succeeded'/);
});

test("reject: T21 without a failed criterion is rejected (a product failure is grounded in a failed criterion)", () => {
  resetCounter();
  const artifact = verificationArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "failed",
        proposed_state: "ready-to-implement",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "verification-1" }],
        verification_analysis: makeVerification({ result: "failed" }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /at least one 'failed' acceptance criterion/);
});

test("reject: T21 whose verification result is not 'failed' is rejected", () => {
  resetCounter();
  const artifact = verificationArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "failed",
        proposed_state: "ready-to-implement",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "verification-1" }],
        verification_analysis: makeVerification({
          result: "blocked",
          acceptance_criteria_results: [
            makeCriterion({ status: "not_run" }),
            makeCriterion({ criterion_id: "AC-002", status: "passed" }),
          ],
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /'failed'/);
});

test("reject: T21 from a succeeded agent is rejected", () => {
  resetCounter();
  const artifact = verificationArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "succeeded",
        proposed_state: "ready-to-implement",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "verification-1" }],
        verification_analysis: makeVerification({
          result: "failed",
          acceptance_criteria_results: [
            makeCriterion({ status: "failed" }),
            makeCriterion({ criterion_id: "AC-002", status: "passed" }),
          ],
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /'failed'/);
});

test("reject: an awaiting-human-decision proposal claiming 'passed' over a not_run criterion is rejected", () => {
  resetCounter();
  const artifact = verificationArtifact();
  // `result: 'passed'` keeps the transition on the T20 pass semantics, which
  // require every criterion to be passed; a verification that left a criterion
  // unverified must not route to the human as if it had passed.
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "verification-1" }],
        verification_analysis: makeVerification({
          result: "passed",
          acceptance_criteria_results: [
            makeCriterion({ status: "not_run" }),
            makeCriterion({ criterion_id: "AC-002", status: "passed" }),
          ],
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /every acceptance criterion/);
});

test("reject: T23 carries a failed criterion (product failures route via T21)", () => {
  resetCounter();
  const artifact = verificationArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "verification-1" }],
        verification_analysis: makeVerification({
          result: "blocked",
          acceptance_criteria_results: [
            makeCriterion({ status: "failed" }),
            makeCriterion({ criterion_id: "AC-002", status: "not_run" }),
          ],
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /no 'failed' criterion/);
});

test("reject: T23 has no unverified criterion to ground the environment failure", () => {
  resetCounter();
  const artifact = verificationArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "verification-1" }],
        verification_analysis: makeVerification({
          result: "blocked",
          acceptance_criteria_results: [
            makeCriterion({ status: "passed" }),
            makeCriterion({ criterion_id: "AC-002", status: "passed" }),
          ],
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /'not_run' or 'blocked'/);
});

test("reject: T23 from an succeeded agent is rejected", () => {
  resetCounter();
  const artifact = verificationArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "succeeded",
        proposed_state: "awaiting-human-decision",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "verification-1" }],
        verification_analysis: makeVerification({
          result: "blocked",
          acceptance_criteria_results: [
            makeCriterion({ status: "not_run" }),
            makeCriterion({ criterion_id: "AC-002", status: "passed" }),
          ],
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /human_decision_required/);
});

test("reject: T20/T21/T23 require a verification-type artifact (policy evidence type)", () => {
  resetCounter();
  const commitOnlyArtifact: OutputArtifact = {
    artifact_id: "commit-9",
    type: "commit",
    uri: "file:///mock-commit",
    content_sha256: "abc",
    created_at: "2025-01-01T00:00:01Z",
  };
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "awaiting-human-decision",
        output_artifacts: [commitOnlyArtifact],
        evidence_refs: [{ artifact_id: "commit-9" }],
        verification_analysis: makeVerification(),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /verification/);
});

function assertRejection(
  d: ReturnType<typeof decideTransition>,
): asserts d is Extract<ReturnType<typeof decideTransition>, { kind: "rejection" }> {
  assert.equal(d.kind, "rejection");
}