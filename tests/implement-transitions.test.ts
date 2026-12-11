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
import type { FlattenedEnvelope, OutputArtifact } from "../lib/engine/envelope.ts";
import { buildImplementAnalysis } from "../lib/implement-analysis.ts";
import {
  buildCiAnalysis,
  recommendCiAnalysis,
  validateCiAnalysis,
} from "../lib/ci-classification.ts";
import {
  ciStepsFromPackage,
  runCi,
  writeCiArtifacts,
} from "../lib/ci-runner.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-implement-smoke-"));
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

const IMPLEMENT_TICKET_ID = ".scratch/l3sf-v0/issues/06-implement-sub-agent.md";

function makeAgentResult(overrides: Partial<FlattenedEnvelope>): FlattenedEnvelope {
  return {
    operation_id: "op-default",
    ticket_id: IMPLEMENT_TICKET_ID,
    agent: "l3sf-implement",
    status: "succeeded",
    proposed_state: null,
    current_state_observed: "ready-to-implement",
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

const TICKET_BODY = `# 06: Implement Sub-agent

**What to build:** A ready-to-implement ticket is dispatched to the Implement Sub-agent, which produces a commit and feeds the inline CI gate.
`;

function ticketPathIn(dir: string): string {
  return join(dir, ".scratch", "l3sf-v0", "issues", "06-implement-sub-agent.md");
}

function commitArtifact(id = "commit-1"): OutputArtifact {
  return {
    artifact_id: id,
    type: "commit",
    uri: "file:///mock-commit",
    content_sha256: "abc",
    created_at: "2025-01-01T00:00:01Z",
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

// A tiny project with real typecheck/test scripts so the inline CI run actually
// executes: both pass, so classifyCiSteps returns `passed`.
function seedPassingProject(dir: string): void {
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "ci-smoke",
      scripts: {
        typecheck: "node -e \"\"",
        test: "node -e \"console.log('all pass')\"",
      },
    }),
    "utf8",
  );
}

test("smoke: ready-to-implement -> commit (T11) -> inline CI passes (T13) -> ready-for-review with full audit chain", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = ticketPathIn(dir);
    mkdirSync(join(dir, ".scratch", "l3sf-v0", "issues"), { recursive: true });
    writeFileSync(
      ticketPath,
      "Status: ready-to-implement\n\n" + TICKET_BODY + "## Audit\n",
      "utf8",
    );
    let ticket = await readTicket(ticketPath);
    assert.equal(ticket.status, "ready-to-implement");

    // --- Implement commits and proposes ready-for-ci (T11) ---
    const commit = commitArtifact();
    const implementResult = makeAgentResult({
      operation_id: "op-implement-001",
      agent: "l3sf-implement",
      status: "succeeded",
      proposed_state: "ready-for-ci",
      current_state_observed: "ready-to-implement",
      reason: "implemented AC-001 and AC-002",
      output_artifacts: [commit],
      evidence_refs: [{ artifact_id: "commit-1" }],
      created_at: "2025-01-01T00:00:01Z",
      implement_analysis: buildImplementAnalysis({
        commit_sha: "abc1234",
        spec_version: "1.0.0",
        acceptance_criteria_version: "1.1.0",
        files_changed: ["src/feature.ts"],
        tests_added: ["tests/feature.test.ts"],
        known_limitations: ["retry logic is only partially covered"],
      }),
    });
    const implementDecision = decideTransition({
      ticket,
      agentResult: implementResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:01Z",
      generateEventId: nextEventId,
    });
    assert.equal(implementDecision.kind, "transition");
    if (implementDecision.kind !== "transition") return;
    assert.equal(implementDecision.transitionId, "T11");
    assert.match(implementDecision.auditEvent.reason, /commit: abc1234/);
    await recordDecision(ticketPath, implementDecision);

    ticket = await readTicket(ticketPath);
    assert.equal(ticket.status, "ready-for-ci");
    assert.equal(ticket.auditEvents.length, 1);

    // --- Orchestrator runs CI inline against the project and records a pass (T13) ---
    seedPassingProject(dir);
    const steps = ciStepsFromPackage({
      typecheck: "node -e \"\"",
      test: "node -e \"console.log('all pass')\"",
    });
    const results = await runCi(steps, dir);
    assert.equal(results.every((r) => r.ok), true);

    const artifactDir = join(dir, ".scratch", "l3sf-v0", "ci", "06-implement-sub-agent");
    const ciArtifacts = await writeCiArtifacts(
      artifactDir,
      IMPLEMENT_TICKET_ID,
      results,
      "2025-01-01T00:00:02Z",
    );
    assert.deepEqual(
      ciArtifacts.map((a) => a.type).sort(),
      ["build-log", "test-report"],
    );

    const ciAnalysis = recommendCiAnalysis(results);
    const ciResult = makeAgentResult({
      operation_id: "op-ci-001",
      agent: "l3sf-orchestrator",
      status: "succeeded",
      proposed_state: "ready-for-review",
      current_state_observed: "ready-for-ci",
      reason: "inline CI passed",
      output_artifacts: ciArtifacts,
      evidence_refs: ciArtifacts.map((a) => ({ artifact_id: a.artifact_id })),
      created_at: "2025-01-01T00:00:02Z",
      ci_analysis: ciAnalysis,
    });
    const ciDecision = decideTransition({
      ticket,
      agentResult: ciResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:02Z",
      generateEventId: nextEventId,
    });
    assert.equal(ciDecision.kind, "transition");
    if (ciDecision.kind !== "transition") return;
    assert.equal(ciDecision.transitionId, "T13");
    assert.match(ciDecision.auditEvent.reason, /ci_result: passed/);
    await recordDecision(ticketPath, ciDecision);

    ticket = await readTicket(ticketPath);
    assert.equal(ticket.status, "ready-for-review");
    assert.deepEqual(
      ticket.auditEvents.map((e) => e.transition_id),
      ["T11", "T13"],
    );
    assert.equal(ticket.auditEvents[0]?.from_state, "ready-to-implement");
    assert.equal(ticket.auditEvents[1]?.from_state, "ready-for-ci");
    assert.equal(ticket.auditEvents[1]?.to_state, "ready-for-review");

    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
    assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");
  } finally {
    cleanup();
  }
});

test("smoke: implementer detects a scope change and stops (T12) -> awaiting-human-decision", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = ticketPathIn(dir);
    mkdirSync(join(dir, ".scratch", "l3sf-v0", "issues"), { recursive: true });
    writeFileSync(
      ticketPath,
      "Status: ready-to-implement\n\n" + TICKET_BODY + "## Audit\n",
      "utf8",
    );
    const ticket = await readTicket(ticketPath);

    const scopeChangeResult = makeAgentResult({
      operation_id: "op-implement-002",
      agent: "l3sf-implement",
      status: "human_decision_required",
      proposed_state: "awaiting-human-decision",
      current_state_observed: "ready-to-implement",
      reason: "AC-003 requires a new data store outside the approved scope",
      created_at: "2025-01-01T00:00:01Z",
      implement_analysis: buildImplementAnalysis({
        commit_sha: null,
        spec_version: "1.0.0",
        acceptance_criteria_version: "1.1.0",
        scope_change: true,
        scope_change_reason: "AC-003 requires a new data store outside the approved scope",
      }),
    });
    const decision = decideTransition({
      ticket,
      agentResult: scopeChangeResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:01Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T12");
    assert.equal(decision.toState, "awaiting-human-decision");
    assert.match(decision.auditEvent.reason, /scope_change: AC-003/);
    await recordDecision(ticketPath, decision);

    const after = await readTicket(ticketPath);
    assert.equal(after.status, "awaiting-human-decision");
    assert.deepEqual(
      after.auditEvents.map((e) => e.transition_id),
      ["T12"],
    );
  } finally {
    cleanup();
  }
});

test("smoke: inline CI fails with a reproducible test failure (T14) -> ready-to-implement with the classification in the audit", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = ticketPathIn(dir);
    mkdirSync(join(dir, ".scratch", "l3sf-v0", "issues"), { recursive: true });
    writeFileSync(
      ticketPath,
      "Status: ready-for-ci\n\n" + TICKET_BODY + "## Audit\n",
      "utf8",
    );
    const ticket = await readTicket(ticketPath);

    // A real failing test step (exit 1) plus a passing typecheck step; the
    // classifier attributes the failure to the first failing step's kind (test).
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "ci-smoke",
        scripts: {
          typecheck: "node -e \"\"",
          test: "node -e \"console.error('1 failing'); process.exit(1)\"",
        },
      }),
      "utf8",
    );
    const steps = ciStepsFromPackage({
      typecheck: "node -e \"\"",
      test: "node -e \"console.error('1 failing'); process.exit(1)\"",
    });
    const results = await runCi(steps, dir);
    const failedStep = results.find((r) => !r.ok);
    assert.ok(failedStep);
    assert.equal(failedStep?.kind, "test");

    const artifactDir = join(dir, ".scratch", "l3sf-v0", "ci", "06-implement-sub-agent");
    const ciArtifacts = await writeCiArtifacts(
      artifactDir,
      IMPLEMENT_TICKET_ID,
      results,
      "2025-01-01T00:00:01Z",
    );
    const ciAnalysis = recommendCiAnalysis(results);
    assert.equal(ciAnalysis.result, "failed");
    assert.equal(ciAnalysis.failure_classification, "test");

    const ciResult = makeAgentResult({
      operation_id: "op-ci-002",
      agent: "l3sf-orchestrator",
      status: "failed",
      proposed_state: "ready-to-implement",
      current_state_observed: "ready-for-ci",
      reason: "inline CI failed: 1 failing test",
      output_artifacts: ciArtifacts,
      evidence_refs: ciArtifacts.map((a) => ({ artifact_id: a.artifact_id })),
      created_at: "2025-01-01T00:00:01Z",
      ci_analysis: ciAnalysis,
    });
    const decision = decideTransition({
      ticket,
      agentResult: ciResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:01Z",
      generateEventId: nextEventId,
    });
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T14");
    assert.equal(decision.toState, "ready-to-implement");
    assert.match(decision.auditEvent.reason, /ci_failure: test/);
    await recordDecision(ticketPath, decision);

    const after = await readTicket(ticketPath);
    assert.equal(after.status, "ready-to-implement");
  } finally {
    cleanup();
  }
});

test("smoke: inline CI cannot spawn a step (T15 infrastructure) -> blocked", async () => {
  resetCounter();
  const dir = makeTempDir();
  try {
    const ticketPath = ticketPathIn(dir);
    mkdirSync(join(dir, ".scratch", "l3sf-v0", "issues"), { recursive: true });
    writeFileSync(
      ticketPath,
      "Status: ready-for-ci\n\n" + TICKET_BODY + "## Audit\n",
      "utf8",
    );
    const ticket = await readTicket(ticketPath);

    // A missing binary produces exit 127 (command not found); the classifier
    // treats it as infrastructure because no code fix can help.
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "ci-smoke",
        scripts: {
          typecheck: "this-tool-does-not-exist --version",
          test: "node -e \"\"",
        },
      }),
      "utf8",
    );
    const steps = ciStepsFromPackage({
      typecheck: "this-tool-does-not-exist --version",
      test: "node -e \"\"",
    });
    const results = await runCi(steps, dir);
    const ciAnalysis = recommendCiAnalysis(results);
    assert.equal(ciAnalysis.result, "failed");
    assert.equal(ciAnalysis.failure_classification, "infrastructure");

    const buildLogArtifact = makeCiArtifact();
    const ciResult = makeAgentResult({
      operation_id: "op-ci-003",
      agent: "l3sf-orchestrator",
      status: "failed",
      proposed_state: "blocked",
      current_state_observed: "ready-for-ci",
      reason: "CI could not run: required tool is missing",
      output_artifacts: [buildLogArtifact],
      evidence_refs: [{ artifact_id: buildLogArtifact.artifact_id }],
      created_at: "2025-01-01T00:00:01Z",
      ci_analysis: ciAnalysis,
    });
    const decision = decideTransition({
      ticket,
      agentResult: ciResult,
      actor: { actorType: "orchestrator", actorId: "l3sf-orchestrator" },
      timestamp: "2025-01-01T00:00:01Z",
      generateEventId: nextEventId,
    });
    if (decision.kind === "rejection") {
      console.error("DECISION REJECTION:", decision.reason);
    }
    assert.equal(decision.kind, "transition");
    if (decision.kind !== "transition") return;
    assert.equal(decision.transitionId, "T15");
    assert.equal(decision.toState, "blocked");
    assert.match(decision.auditEvent.reason, /ci_failure: infrastructure/);
    await recordDecision(ticketPath, decision);

    const after = await readTicket(ticketPath);
    assert.equal(after.status, "blocked");
    // The classification must land in the audit chain.
    assert.match(after.auditEvents[0]?.reason ?? "", /infrastructure/);
  } finally {
    cleanup();
  }
});

function makeCiArtifact(): OutputArtifact {
  return {
    artifact_id: "ci-build-log-1",
    type: "build-log",
    uri: "file:///.scratch/l3sf-v0/ci/06-implement-sub-agent/build.log",
    content_sha256: "abc",
    created_at: "2025-01-01T00:00:01Z",
  };
}

test("buildCiAnalysis round-trips through validateCiAnalysis (guard parity)", () => {
  const analysis = buildCiAnalysis({
    result: "failed",
    failure_classification: "test",
    reason: "step 'test' failed with exit code 1",
    steps: [
      {
        name: "test",
        command: "npm run test",
        kind: "test",
        ok: false,
        exit_code: 1,
        stdout: "",
        stderr: "boom",
        duration_ms: 5,
      },
    ],
  });
  const r = validateCiAnalysis(analysis);
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.result.failure_classification, "test");
});