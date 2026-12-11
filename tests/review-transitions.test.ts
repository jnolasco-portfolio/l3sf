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
import {
  buildReviewAnalysis,
  buildReviewFinding,
  type ReviewAnalysis,
  type ReviewFinding,
} from "../lib/review-analysis.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-review-smoke-"));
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

const REVIEW_TICKET_ID = ".scratch/l3sf-v0/issues/07-review-sub-agent.md";

function makeAgentResult(overrides: Partial<FlattenedEnvelope> = {}): FlattenedEnvelope {
  return {
    operation_id: "op-default",
    ticket_id: REVIEW_TICKET_ID,
    agent: "l3sf-review",
    status: "succeeded",
    proposed_state: null,
    current_state_observed: "ready-for-review",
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

const TICKET_BODY = `# 07: Review Sub-agent

**What to build:** A ready-for-review ticket is dispatched to the Review Sub-agent, which evaluates the diff against the 12-dimension rubric and emits review_finding records.
`;

function ticketPathIn(dir: string): string {
  return join(dir, ".scratch", "l3sf-v0", "issues", "07-review-sub-agent.md");
}

function reviewArtifact(id = "review-1"): OutputArtifact {
  return {
    artifact_id: id,
    type: "review",
    uri: "file:///.scratch/l3sf-v0/reviews/07-review-sub-agent/review.md",
    content_sha256: "abc",
    created_at: "2025-01-01T00:00:01Z",
  };
}

function makeFinding(
  overrides: Partial<ReviewFinding> = {},
): ReviewFinding {
  return buildReviewFinding({
    finding_id: "F-1",
    dimension: "correctness",
    severity: "non_blocking",
    file: "src/feature.ts",
    location: "22",
    description: "variable name shadows the module name",
    impact: "low; no behavioral effect",
    recommendation: "rename the local for readability",
    ...overrides,
  });
}

function makeReview(
  overrides: Partial<ReviewAnalysis> = {},
): ReviewAnalysis {
  return buildReviewAnalysis({
    result: "approved",
    reviewed_commit_sha: "abc1234",
    findings: [makeFinding()],
    reason: "evaluated commit abc1234 against the 12-dimension rubric",
    ...overrides,
  });
}

function inputs(
  overrides: Partial<DecideInputs>,
): DecideInputs {
  return {
    ticket: {
      filePath: REVIEW_TICKET_ID,
      status: "ready-for-review",
      preamble: "",
      body: TICKET_BODY,
      auditEvents: [],
      evidenceSha: null,
      evidenceRecordedAt: null,
    },
    agentResult: makeAgentResult(),
    actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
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

test("smoke: ready-for-review -> review approves with a non-blocking nit (T18) -> ready-for-verify with the review artifact recorded", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = ticketPathIn(dir);
    mkdirSync(join(dir, ".scratch", "l3sf-v0", "issues"), { recursive: true });
    writeFileSync(
      ticketPath,
      "Status: ready-for-review\n\n" + TICKET_BODY + "## Audit\n",
      "utf8",
    );
    let ticket = await readTicket(ticketPath);
    assert.equal(ticket.status, "ready-for-review");

    const artifact = reviewArtifact();
    const reviewResult = makeAgentResult({
      operation_id: "op-review-001",
      status: "succeeded",
      proposed_state: "ready-for-verify",
      current_state_observed: "ready-for-review",
      reason: "approving commit abc1234; one non-blocking nit",
      output_artifacts: [artifact],
      evidence_refs: [{ artifact_id: "review-1" }],
      created_at: "2025-01-01T00:00:01Z",
      review_analysis: makeReview(),
    });
    const reviewDecision = decideTransition({
      ticket,
      agentResult: reviewResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:01Z",
      generateEventId: nextEventId,
    });
    assert.equal(reviewDecision.kind, "transition");
    if (reviewDecision.kind !== "transition") return;
    assert.equal(reviewDecision.transitionId, "T18");
    assert.equal(reviewDecision.toState, "ready-for-verify");
    assert.match(reviewDecision.auditEvent.reason, /review: approved/);
    assert.match(reviewDecision.auditEvent.reason, /0 blocking findings/);
    await recordDecision(ticketPath, reviewDecision);

    ticket = await readTicket(ticketPath);
    assert.equal(ticket.status, "ready-for-verify");
    assert.deepEqual(
      ticket.auditEvents.map((e) => e.transition_id),
      ["T18"],
    );
    assert.equal(ticket.auditEvents[0]?.from_state, "ready-for-review");
    assert.equal(ticket.auditEvents[0]?.to_state, "ready-for-verify");

    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
    assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");
  } finally {
    cleanup();
  }
});

test("smoke: ready-for-review -> review finds one blocking finding (T17) -> ready-to-implement with the finding listed in ## Audit", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = ticketPathIn(dir);
    mkdirSync(join(dir, ".scratch", "l3sf-v0", "issues"), { recursive: true });
    writeFileSync(
      ticketPath,
      "Status: ready-for-review\n\n" + TICKET_BODY + "## Audit\n",
      "utf8",
    );
    const ticket = await readTicket(ticketPath);

    const artifact = reviewArtifact("review-2");
    const reviewResult = makeAgentResult({
      operation_id: "op-review-002",
      status: "failed",
      proposed_state: "ready-to-implement",
      current_state_observed: "ready-for-review",
      reason: "blocking correctness defect must be fixed before verification",
      output_artifacts: [artifact],
      evidence_refs: [{ artifact_id: "review-2" }],
      created_at: "2025-01-01T00:00:01Z",
      review_analysis: makeReview({
        result: "changes_requested",
        findings: [
          makeFinding({
            severity: "blocking",
            description: "the boundary check is inverted at the top of the loop",
            impact: "incorrect results for inputs at the documented boundary",
            recommendation: "invert the comparison and add a boundary regression test",
          }),
        ],
        reason: "blocking correctness defect found; must be fixed in scope",
      }),
    });
    const decision = decideTransition({
      ticket,
      agentResult: reviewResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:01Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T17");
    assert.equal(decision.toState, "ready-to-implement");

    // The blocking finding must be listed in the audit event's reason so the
    // ticket's ## Audit carries the findings themselves (ticket 07 item 8).
    assert.match(decision.auditEvent.reason, /review: changes_requested/);
    assert.match(decision.auditEvent.reason, /F-1 \[correctness\] src\/feature\.ts:22/);
    assert.match(
      decision.auditEvent.reason,
      /the boundary check is inverted at the top of the loop/,
    );
    await recordDecision(ticketPath, decision);

    const after = await readTicket(ticketPath);
    assert.equal(after.status, "ready-to-implement");
    assert.deepEqual(
      after.auditEvents.map((e) => e.transition_id),
      ["T17"],
    );
    assert.match(after.auditEvents[0]?.reason ?? "", /F-1 \[correctness\]/);
  } finally {
    cleanup();
  }
});

test("smoke: ready-for-review -> review flags a scope question (T19) -> awaiting-human-decision", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = ticketPathIn(dir);
    mkdirSync(join(dir, ".scratch", "l3sf-v0", "issues"), { recursive: true });
    writeFileSync(
      ticketPath,
      "Status: ready-for-review\n\n" + TICKET_BODY + "## Audit\n",
      "utf8",
    );
    const ticket = await readTicket(ticketPath);

    const artifact = reviewArtifact("review-3");
    const reviewResult = makeAgentResult({
      operation_id: "op-review-003",
      status: "human_decision_required",
      proposed_state: "awaiting-human-decision",
      current_state_observed: "ready-for-review",
      reason: "implementation crosses into the legacy module; scope decision needed",
      output_artifacts: [artifact],
      evidence_refs: [{ artifact_id: "review-3" }],
      created_at: "2025-01-01T00:00:01Z",
      review_analysis: makeReview({
        result: "human_decision_required",
        findings: [
          makeFinding({
            dimension: "scope compliance",
            description: "the diff touches the legacy module the spec does not name",
            impact: "the change may extend beyond the approved scope",
            recommendation: "a human decides whether the legacy touch stays in scope",
          }),
        ],
        reason: "scope question: the legacy-module touch is outside the approved scope",
      }),
    });
    const decision = decideTransition({
      ticket,
      agentResult: reviewResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:01Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T19");
    assert.equal(decision.toState, "awaiting-human-decision");
    assert.match(decision.auditEvent.reason, /review: human_decision_required/);
    await recordDecision(ticketPath, decision);

    const after = await readTicket(ticketPath);
    assert.equal(after.status, "awaiting-human-decision");
    assert.deepEqual(
      after.auditEvents.map((e) => e.transition_id),
      ["T19"],
    );
  } finally {
    cleanup();
  }
});

// --- Guard rejections (step 9g; no file I/O) ---

test("reject: T18 without review_analysis is rejected", () => {
  resetCounter();
  const artifact = reviewArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "ready-for-verify",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "review-1" }],
        review_analysis: null,
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /review_analysis/);
});

test("reject: T18 reports a populated review but the verdict does not match the transition", () => {
  resetCounter();
  const artifact = reviewArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "ready-for-verify",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "review-1" }],
        review_analysis: makeReview({
          result: "changes_requested",
          findings: [
            makeFinding({
              severity: "blocking",
              description: "the boundary check is inverted",
              impact: "bad results",
              recommendation: "fix it",
            }),
          ],
          reason: "blocking defect",
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /'approved'/);
});

test("reject: T18 carries a blocking finding in the approved review", () => {
  resetCounter();
  const artifact = reviewArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        proposed_state: "ready-for-verify",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "review-1" }],
        review_analysis: makeReview({
          findings: [makeFinding({ severity: "blocking" })],
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /no blocking findings/);
});

test("reject: T18 from a failed agent is rejected (failing agents must not advance)", () => {
  resetCounter();
  const artifact = reviewArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "failed",
        proposed_state: "ready-for-verify",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "review-1" }],
        review_analysis: makeReview(),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /must not advance|'succeeded'/);
});

test("reject: T17 without a blocking finding is rejected", () => {
  resetCounter();
  const artifact = reviewArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "failed",
        proposed_state: "ready-to-implement",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "review-1" }],
        review_analysis: makeReview({
          result: "changes_requested",
          findings: [makeFinding({ severity: "non_blocking" })],
          reason: "one nit",
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /at least one blocking finding/);
});

test("reject: T17 proposes a verdict that is not changes_requested", () => {
  resetCounter();
  const artifact = reviewArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "failed",
        proposed_state: "ready-to-implement",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "review-1" }],
        review_analysis: makeReview({
          findings: [makeFinding({ severity: "blocking" })],
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /'changes_requested'/);
});

test("reject: T17 references a commit SHA that is not SHA-shaped", () => {
  resetCounter();
  const artifact = reviewArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "failed",
        proposed_state: "ready-to-implement",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "review-1" }],
        review_analysis: makeReview({
          result: "changes_requested",
          reviewed_commit_sha: "not-a-sha",
          findings: [makeFinding({ severity: "blocking" })],
          reason: "blocking defect",
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /reviewed_commit_sha/);
});

test("reject: T19 carries a blocking finding (blocking routes via T17)", () => {
  resetCounter();
  const artifact = reviewArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "review-1" }],
        review_analysis: makeReview({
          result: "human_decision_required",
          findings: [makeFinding({ severity: "blocking" })],
          reason: "a blocking matter for the human",
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /no blocking findings/);
});

test("reject: T19 has no findings to ground the human decision", () => {
  resetCounter();
  const artifact = reviewArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "human_decision_required",
        proposed_state: "awaiting-human-decision",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "review-1" }],
        review_analysis: makeReview({
          result: "human_decision_required",
          findings: [],
          reason: "something needs a human",
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /non-empty/);
});

test("reject: T19 from a succeeded agent is rejected", () => {
  resetCounter();
  const artifact = reviewArtifact();
  const d = decideTransition(
    inputs({
      agentResult: makeAgentResult({
        status: "succeeded",
        proposed_state: "awaiting-human-decision",
        output_artifacts: [artifact],
        evidence_refs: [{ artifact_id: "review-1" }],
        review_analysis: makeReview({
          result: "human_decision_required",
          reason: "a scope matter needs a human",
        }),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /human_decision_required/);
});

test("reject: T17/T18 require a review-type artifact (policy evidence type)", () => {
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
        proposed_state: "ready-for-verify",
        output_artifacts: [commitOnlyArtifact],
        evidence_refs: [{ artifact_id: "commit-9" }],
        review_analysis: makeReview(),
      }),
    }),
  );
  assertRejection(d);
  assert.match(d.reason, /review/);
});

function assertRejection(
  d: ReturnType<typeof decideTransition>,
): asserts d is Extract<ReturnType<typeof decideTransition>, { kind: "rejection" }> {
  assert.equal(d.kind, "rejection");
}