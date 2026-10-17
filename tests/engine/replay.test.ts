// Replay harness tests (ticket 05 items 1–2, 5). Drives `dsf dispatch <NN>`
// and `dsf answer-gate <NN>` end-to-end against a fixture ticket, with a mock
// opencode binary (`tests/engine/replay-driver.mjs`) that emits canned
// envelopes from a JSON replay script (`tests/smoke/canned-envelopes/happy-path.json`)
// — one per dispatch, in workflow order. Asserts:
//   1. the full happy path lands the ticket in `done` via T02 → T06 → T08 →
//      T11 → T13 → T18 → T20 → T26 → T28, with both human gates answered by a
//      `human` actor and every audit event schema-valid;
//   2. the failure modes: TICKET_NOT_FOUND, TICKET_NOT_DISPATCHABLE, and a
//      rejected envelope (DISPATCH_REJECTED + rejection audit event);
//   3. the single-shot envelope mode (`DSF_REPLAY_ENVELOPE`) still drives a
//      one-step dispatch (the legacy seam intake/resume verb tests depend on).
//
// The replay harness runs in CI without an LLM, without a network, and without
// a real opencode binary: OPENCODE_BIN points at the replay driver, so the
// provider short-circuits before any `which opencode`/package.json lookup.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { validateAuditEvent } from "../../lib/audit-log.ts";
import {
  DRIVER_PATH,
  assertNoWorkflowResidue,
  cleanupTempWorktrees,
  copyReplayScript,
  makeTempWorktree,
  readTicketIn,
  runHappyPath,
  runDsf,
  seedFreshTicket,
} from "../smoke/dsf-workflow.ts";

function writeCannedEnvelope(dir: string, envelope: object): string {
  const path = join(dir, "canned-envelope.json");
  writeFileSync(path, JSON.stringify(envelope));
  return path;
}

// The canned Triage envelope the replay seam feeds the subgraph's model slot.
// Mirrors the schema `lib/engine/envelope.ts` enforces — the tool loop's
// `Output.object({ schema: DispatchEnvelopeSchema })` parses it directly and
// the 13-step procedure's `decide()` accepts it as a T02 transition.
function triageAcceptEnvelope(): object {
  return {
    operation_id: "op-replay-triage-1",
    ticket_id: ".scratch/engine-inversion/issues/03-dispatch-verb-triage-only.md",
    agent: "dsf-triage",
    status: "succeeded",
    proposed_state: "ready-to-spec",
    current_state_observed: "needs-triage",
    reason: "valid request: dispatch verb slice, in scope, ready to specify",
    output_artifacts: [],
    evidence_refs: [],
    warnings: [],
    errors: [],
    created_at: "2026-09-18T12:00:00Z",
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
        similarity_reason: "no similar ticket covers this end-to-end dispatch slice",
        recommended_action: "continue_investigation",
      },
      body_quote: "Implement the first end-to-end mutating verb: `dsf dispatch <NN>` for triage.",
    },
  };
}

// The fixture ticket's feature and slug for the single-shot tests (they keep
// the ticket-03 naming so the old seeds read unchanged).
const SINGLE_FEATURE = "engine-inversion";
const SINGLE_TICKET_SLUG = "dispatch-verb-triage-only";

const FRESH_TICKET_CONTENT = `Status: needs-triage

# 03: dispatch-verb-triage-only

Implement the first end-to-end mutating verb: \`dsf dispatch <NN>\` for triage.

## Audit
`;

function writeTicket(
  dir: string,
  content: string,
  feature: string = SINGLE_FEATURE,
  nn: string = "03",
  slug: string = SINGLE_TICKET_SLUG,
): string {
  const issuesDir = join(dir, ".scratch", feature, "issues");
  mkdirSync(issuesDir, { recursive: true });
  const path = join(issuesDir, `${nn}-${slug}.md`);
  writeFileSync(path, content);
  return path;
}

function readAuditEvents(ticketPath: string): unknown[] {
  const content = readFileSync(ticketPath, "utf8");
  const auditSection = content.split(/^##\s+Audit\s*$/m)[1] ?? "";
  return auditSection
    .split(/\r?\n/)
    .map((l: string) => l.trim())
    .filter((l: string) => l.length > 0)
    .map((l: string) => JSON.parse(l));
}

test("replay: one ticket needs-triage -> done through all six Sub-agents and both human gates via the CLI", () => {
  const dir = makeTempWorktree();
  try {
    seedFreshTicket(dir);
    const script = copyReplayScript(dir);

    // The nine-step walk itself lives in dsf-workflow.ts (shared with the
    // smoke) so the two suites cannot drift; this test asserts the audit
    // the walk produced.
    const done = runHappyPath(dir, script);

    // --- The v0 acceptance: a done ticket with a complete, valid audit ---
    assert.equal(done.status, "done");
    // Ticket 11: the replayed implement (T11) and review (T18) dispatches
    // each append one guard-skip note, interleaved after their
    // transitions; transition assertions filter to event_type transition.
    const transitions = done.auditEvents.filter(
      (e) => e.event_type === "transition",
    );
    const skipNotes = done.auditEvents.filter(
      (e) => e.event_type === "note" && e.reason.includes("guard skipped"),
    );
    assert.equal(skipNotes.length, 2, "one guard-skip note each for the replayed implement and review dispatches");
    assert.equal(transitions.length, 9);
    assert.deepEqual(
      transitions.map((e) => e.transition_id),
      ["T02", "T06", "T08", "T11", "T13", "T18", "T20", "T26", "T28"],
      "the audit history must cover every transition in order",
    );

    // Every audit event schema-valid (readTicket rejects malformed sections;
    // this guards against well-formed-but-invalid lines).
    for (const event of done.auditEvents) {
      assert.ok(
        validateAuditEvent(event),
        `audit event '${event.event_id}' failed schema validation`,
      );
    }

    // The two human gates were answered by a human; the six Sub-agent steps
    // were recorded under each worker's own identity (CI is the Orchestrator's).
    assert.equal(transitions[0]?.actor_id, "dsf-triage");
    assert.equal(transitions[1]?.actor_id, "dsf-refine");
    assert.equal(transitions[2]?.actor_type, "human");
    assert.equal(transitions[2]?.actor_id, "human-answer-gate");
    assert.equal(transitions[3]?.actor_id, "dsf-implement");
    assert.equal(transitions[4]?.actor_id, "dsf-orchestrator");
    assert.equal(transitions[5]?.actor_id, "dsf-review");
    assert.equal(transitions[6]?.actor_id, "dsf-verify");
    assert.equal(transitions[7]?.actor_type, "human");
    assert.equal(transitions[7]?.actor_id, "human-answer-gate");
    assert.equal(transitions[8]?.actor_id, "dsf-merge");

    // Both gates recorded an approval artifact in their evidence.
    assert.equal(transitions[2]?.evidence_refs.length, 1);
    assert.equal(transitions[7]?.evidence_refs.length, 1);

    assertNoWorkflowResidue(dir);
  } finally {
    cleanupTempWorktrees();
  }
});

test("replay: dsf dispatch <NN> transitions a fixture ticket at needs-triage to ready-to-spec (single-shot mode)", () => {
  const dir = makeTempWorktree();
  try {
    const ticketPath = writeTicket(dir, FRESH_TICKET_CONTENT);
    const envelopePath = writeCannedEnvelope(dir, triageAcceptEnvelope());

    const result = runDsf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        DSF_REPLAY_ENVELOPE: envelopePath,
      },
      "dispatch",
      "03",
      "--feature=" + SINGLE_FEATURE,
      `--cwd=${dir}`,
    );

    assert.equal(
      result.status,
      0,
      `expected exit 0 on a successful transition; got ${result.status}\n` +
        `stderr: ${result.stderr}\nstdout: ${result.stdout}`,
    );

    // Stdout carries the transition summary as a single JSON line so a
    // shell pipeline can pipe it through `jq` without parsing prose.
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "transition");
    assert.equal(summary.transition_id, "T02");
    assert.equal(summary.from_state, "needs-triage");
    assert.equal(summary.to_state, "ready-to-spec");

    // The ticket file on disk now reads `ready-to-spec` and carries exactly
    // one `transition` event under `## Audit`.
    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: ready-to-spec/m);
    const events = readAuditEvents(ticketPath);
    assert.equal(events.length, 1, `expected 1 audit event; got ${events.length}`);
    const event = events[0] as unknown as Record<string, unknown>;
    assert.equal(event.event_type, "transition");
    assert.equal(event.transition_id, "T02");
    assert.equal(event.from_state, "needs-triage");
    assert.equal(event.to_state, "ready-to-spec");
    assert.equal(event.actor_type, "agent");
    assert.equal(event.actor_id, "dsf-triage");

    // No residue from the atomic-write path or the per-ticket flock.
    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
    assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");
  } finally {
    cleanupTempWorktrees();
  }
});

test("replay: dispatch against a missing ticket exits 1 with TICKET_NOT_FOUND", () => {
  const dir = makeTempWorktree();
  try {
    const envelopePath = writeCannedEnvelope(dir, triageAcceptEnvelope());
    const result = runDsf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        DSF_REPLAY_ENVELOPE: envelopePath,
      },
      "dispatch",
      "99",
      "--feature=" + SINGLE_FEATURE,
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_NOT_FOUND");
  } finally {
    cleanupTempWorktrees();
  }
});

test("replay: dispatch against a ticket at a human-gate state exits 1 with TICKET_NOT_DISPATCHABLE", () => {
  const dir = makeTempWorktree();
  try {
    writeTicket(
      dir,
      `Status: spec-awaiting-human\n\n# 03\n\n## Audit\n`,
    );
    const envelopePath = writeCannedEnvelope(dir, triageAcceptEnvelope());
    const result = runDsf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        DSF_REPLAY_ENVELOPE: envelopePath,
      },
      "dispatch",
      "03",
      "--feature=" + SINGLE_FEATURE,
      `--cwd=${dir}`,
    );
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_NOT_DISPATCHABLE");
    assert.match(parsed.message, /spec-awaiting-human/);
  } finally {
    cleanupTempWorktrees();
  }
});

test("replay: dispatch with a rejected envelope appends a rejection event and exits 1", () => {
  const dir = makeTempWorktree();
  try {
    const ticketPath = writeTicket(dir, FRESH_TICKET_CONTENT);
    // The 13-step procedure refuses this envelope: it proposes
    // `done` from `needs-triage`, which is not a legal current-scope transition.
    const rejectingEnvelope = {
      ...triageAcceptEnvelope(),
      proposed_state: "done",
      reason: "attempting to skip straight to done",
    };
    const envelopePath = writeCannedEnvelope(dir, rejectingEnvelope);
    const result = runDsf(
      {
        OPENCODE_BIN: DRIVER_PATH,
        DSF_REPLAY_ENVELOPE: envelopePath,
      },
      "dispatch",
      "03",
      "--feature=" + SINGLE_FEATURE,
      `--cwd=${dir}`,
    );

    assert.equal(result.status, 1, "a rejection must exit 1");
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "DISPATCH_REJECTED");
    assert.match(parsed.message, /not a legal current-scope transition/);

    // The ticket is parked at needs-triage (no Status change) and the
    // ## Audit section has one rejection event whose reason matches stderr.
    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: needs-triage/m);
    const events = readAuditEvents(ticketPath);
    assert.equal(events.length, 1);
    const event = events[0] as unknown as Record<string, unknown>;
    assert.equal(event.event_type, "rejection");
    assert.equal(event.from_state, "needs-triage");
    assert.equal(event.to_state, "needs-triage");
    assert.equal(event.actor_type, "agent");
    assert.equal(event.actor_id, "dsf-triage");

    assert.ok(!existsSync(`${ticketPath}.tmp`), ".tmp must be cleaned up");
    assert.ok(!existsSync(`${ticketPath}.lock`), ".lock must be cleaned up");
  } finally {
    cleanupTempWorktrees();
  }
});

// Ticket 04: the first workflow role (triage) migrated to a LangGraph subgraph.
// This test drives the new path end-to-end with a single canned triage
// envelope (no OPENCODE_BIN, no mock worker binary — the replay seam feeds
// the subgraph's model slot via `lib/engine/replay-cassette.ts`) and asserts
// the T02 transition lands on disk exactly as the subprocess path did.
test("replay: dsf dispatch 01 drives the triage LangGraph subgraph and lands T02 (canned triage envelope)", () => {
  const dir = makeTempWorktree();
  try {
    seedFreshTicket(dir);
    const envelopePath = writeCannedEnvelope(dir, {
      operation_id: "op-replay-triage-01",
      ticket_id: ".scratch/dsf-v0/issues/01-hello-world.md",
      agent: "dsf-triage",
      status: "succeeded",
      proposed_state: "ready-to-spec",
      current_state_observed: "needs-triage",
      reason: "request is valid, understood, and in scope",
      output_artifacts: [],
      evidence_refs: [],
      warnings: [],
      errors: [],
      created_at: "2026-09-16T00:00:01Z",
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
          similarity_reason: "no similar ticket covers this end-to-end dispatch slice",
          recommended_action: "continue_investigation",
        },
        body_quote: "Return a canned greeting from GET /greeting so users have a hello-world endpoint to call.",
      },
    });

    // No OPENCODE_BIN: triage runs the subgraph; the canned envelope feeds it
    // through DSF_REPLAY_ENVELOPE (lib/engine/replay-cassette.ts).
    const result = runDsf(
      { DSF_REPLAY_ENVELOPE: envelopePath },
      "dispatch",
      "01",
      "--feature=dsf-v0",
      `--cwd=${dir}`,
    );

    assert.equal(
      result.status,
      0,
      `expected exit 0 on a successful transition; got ${result.status}\n` +
        `stderr: ${result.stderr}\nstdout: ${result.stdout}`,
    );

    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "transition");
    assert.equal(summary.transition_id, "T02");
    assert.equal(summary.from_state, "needs-triage");
    assert.equal(summary.to_state, "ready-to-spec");

    const ticket = readTicketIn(dir);
    assert.equal(ticket.status, "ready-to-spec");
    assert.equal(ticket.auditEvents.length, 1, `expected 1 audit event; got ${ticket.auditEvents.length}`);
    const event = ticket.auditEvents[0] as unknown as Record<string, unknown>;
    assert.equal(event.event_type, "transition");
    assert.equal(event.transition_id, "T02");
    assert.equal(event.from_state, "needs-triage");
    assert.equal(event.to_state, "ready-to-spec");
    assert.equal(event.actor_type, "agent");
    assert.equal(event.actor_id, "dsf-triage");

    assertNoWorkflowResidue(dir);
  } finally {
    cleanupTempWorktrees();
  }
});
// Ticket 06: the implement role migrated to a LangGraph subgraph.
test("replay: dsf dispatch 02 drives the implement LangGraph subgraph and lands T11 (canned implement envelope)", () => {
  const dir = makeTempWorktree();
  try {
    writeTicket(dir, `Status: ready-to-implement\n\n# 02\n\n## Audit\n`, "dsf-v0", "02", "implement-test");
    const envelopePath = writeCannedEnvelope(dir, {
      operation_id: "op-replay-implement-01",
      ticket_id: ".scratch/dsf-v0/issues/02",
      agent: "dsf-implement",
      status: "succeeded",
      proposed_state: "ready-for-ci",
      current_state_observed: "ready-to-implement",
      reason: "valid implementation with one commit and passing tests",
      output_artifacts: [{
        artifact_id: "commit-abc123def4567890abc123def4567890abc123de",
        type: "commit",
        uri: "refs/heads/implement-test",
        sha: "abc123def4567890abc123def4567890abc123de",
        created_at: "2026-09-18T12:00:00Z",
      }],
      evidence_refs: [{ artifact_id: "commit-abc123def4567890abc123def4567890abc123de" }],
      warnings: [],
      errors: [],
      created_at: "2026-09-18T12:00:00Z",
      kind: "implement",
      implement_analysis: {
        commit_sha: "abc123def4567890abc123def4567890abc123de",
        spec_version: "1.0.0",
        acceptance_criteria_version: "1.0.0",
        files_changed: ["src/feature.ts"],
        tests_added: ["tests/feature.test.ts"],
        known_limitations: ["limited to core logic"],
        scope_change: false,
        scope_change_reason: null,
      },
    });

    const result = runDsf({ DSF_REPLAY_ENVELOPE: envelopePath }, "dispatch", "02", "--feature=dsf-v0", `--cwd=${dir}`);
    assert.equal(result.status, 0, `expected exit 0; got ${result.status}\nstderr: ${result.stderr}\nstdout: ${result.stdout}`);
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "transition");
    assert.equal(summary.transition_id, "T11");
    assert.equal(summary.from_state, "ready-to-implement");
    assert.equal(summary.to_state, "ready-for-ci");
    const ticketPath = join(dir, ".scratch", "dsf-v0", "issues", "02-implement-test.md");
    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: ready-for-ci/m);
    const eventsRaw = after.split(/##\s+Audit\s*$/m)[1];
    const events = eventsRaw !== undefined
      ? eventsRaw.trim().split(/\r?\n/).filter((l: string) => l.length > 0).map((l: string) => JSON.parse(l))
      : [];
    assert.equal(events.length, 2, `expected 1 transition + 1 guard-skip note; got ${events.length}`);
    const event = events[0] as Record<string, unknown>;
    assert.equal(event.event_type, "transition");
    assert.equal(event.transition_id, "T11");
    assert.equal(event.from_state, "ready-to-implement");
    assert.equal(event.to_state, "ready-for-ci");
    assert.equal(event.actor_type, "agent");
    assert.equal(event.actor_id, "dsf-implement");
    // Ticket 11: the replayed implement dispatch is not commit-newness
    // checked (no real agent turn) and must record that in the audit.
    const note = events[1] as Record<string, unknown>;
    assert.equal(note.event_type, "note");
    assert.equal(note.transition_id, "");
    assert.match(
      note.reason as string,
      /t11-commit-newness-guard skipped: replay cassette active/,
    );
    assertNoWorkflowResidue(dir);
  } finally {
    cleanupTempWorktrees();
  }
});
// Ticket 07: review role migrated to LangGraph subgraph.
test("replay: dsf dispatch 03 drives the review LangGraph subgraph and lands T18 (canned review envelope)", () => {
  const dir = makeTempWorktree();
  try {
    writeTicket(dir, `Status: ready-for-review\n\n# 03\n\n## Audit\n`, "dsf-v0", "03", "review-test");
    const envelopePath = writeCannedEnvelope(dir, {
      operation_id: "op-replay-review-01",
      ticket_id: ".scratch/dsf-v0/issues/03",
      agent: "dsf-review",
      status: "succeeded",
      proposed_state: "ready-for-verify",
      current_state_observed: "ready-for-review",
      reason: "review approved: zero blocking findings, one informational nit",
      output_artifacts: [{
        artifact_id: "review-abc123def4567890abc123def4567890abc123de",
        type: "review",
        uri: "refs/heads/review-test",
        content_sha256: "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
        created_at: "2026-09-18T12:00:00Z",
      }],
      evidence_refs: [{ artifact_id: "review-abc123def4567890abc123def4567890abc123de" }],
      warnings: [],
      errors: [],
      created_at: "2026-09-18T12:00:00Z",
      kind: "review",
      review_analysis: {
        result: "approved",
        reviewed_commit_sha: "abc123def4567890abc123def4567890abc123de",
        findings: [
          {
            finding_id: "FIND-001",
            dimension: "correctness",
            severity: "informational",
            file: "src/main.ts",
            location: "10:5",
            description: "variable naming could be improved",
            impact: "low",
            recommendation: "rename tmp to result",
          },
        ],
        reason: "Implementation is correct and follows best practices",
      },
    });
    const result = runDsf({ DSF_REPLAY_ENVELOPE: envelopePath }, "dispatch", "03", "--feature=dsf-v0", `--cwd=${dir}`);
    assert.equal(result.status, 0, `expected exit 0; got ${result.status}\nstderr: ${result.stderr}\nstdout: ${result.stdout}`);
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "transition");
    assert.equal(summary.transition_id, "T18");
    assert.equal(summary.from_state, "ready-for-review");
    assert.equal(summary.to_state, "ready-for-verify");
    const ticketPath = join(dir, ".scratch", "dsf-v0", "issues", "03-review-test.md");
    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: ready-for-verify/m);
    const eventsRaw = after.split(/##\s+Audit\s*$/m)[1];
    const events = eventsRaw !== undefined
      ? eventsRaw.trim().split(/\r?\n/).filter((l: string) => l.length > 0).map((l: string) => JSON.parse(l))
      : [];
    assert.equal(events.length, 2, `expected 1 transition + 1 guard-skip note; got ${events.length}`);
    const event = events[0] as Record<string, unknown>;
    assert.equal(event.event_type, "transition");
    assert.equal(event.transition_id, "T18");
    assert.equal(event.from_state, "ready-for-review");
    assert.equal(event.to_state, "ready-for-verify");
    assert.equal(event.actor_type, "agent");
    assert.equal(event.actor_id, "dsf-review");
    // Ticket 11: the replayed review dispatch is not staleness-checked and
    // must record that in the audit (ticket 12 removes this skip).
    const note = events[1] as Record<string, unknown>;
    assert.equal(note.event_type, "note");
    assert.equal(note.transition_id, "");
    assert.match(
      note.reason as string,
      /t11-binding-staleness-guard skipped: replay cassette active/,
    );
    assertNoWorkflowResidue(dir);
  } finally {
    cleanupTempWorktrees();
  }
});
// Ticket 08: verify role migrated to LangGraph subgraph.
test("replay: dsf dispatch 04 drives the verify LangGraph subgraph and lands T20 (canned verify envelope)", () => {
  const dir = makeTempWorktree();
  try {
    writeTicket(
      dir,
      `Status: ready-for-verify\n\n# 04\n\n## Audit\n{"event_id":"e1","ticket_id":".scratch/dsf-v0/issues/04","operation_id":"op-impl-1","event_type":"transition","transition_id":"T11","from_state":"ready-to-implement","to_state":"ready-for-ci","actor_type":"agent","actor_id":"dsf-implement","reason":"implemented feature [commit: abc123def4567890abc123def4567890abc123de; spec 1.0.0; acceptance criteria 1.0.0]","evidence_refs":[],"timestamp":"2026-09-18T12:00:00Z"}\n`,
      "dsf-v0",
      "04",
      "verify-test",
    );
    const envelopePath = writeCannedEnvelope(dir, {
      operation_id: "op-replay-verify-01",
      ticket_id: ".scratch/dsf-v0/issues/04",
      agent: "dsf-verify",
      status: "succeeded",
      proposed_state: "awaiting-human-decision",
      current_state_observed: "ready-for-verify",
      reason: "all acceptance criteria passed",
      output_artifacts: [{
        artifact_id: "verification-pass-001",
        type: "verification",
        uri: "verification/abc123",
        content_sha256: "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
        created_at: "2026-09-18T12:00:00Z",
      }],
      evidence_refs: [{ artifact_id: "verification-pass-001" }],
      warnings: [],
      errors: [],
      created_at: "2026-09-18T12:00:00Z",
      kind: "verify",
      verification_analysis: {
        commit_sha: "abc123def4567890abc123def4567890abc123de",
        acceptance_criteria_results: [
          {
            criterion_id: "AC-001",
            status: "passed",
            evidence_refs: [{ artifact_id: "test-run-001" }],
            notes: "Typecheck passes",
          },
          {
            criterion_id: "AC-002",
            status: "passed",
            evidence_refs: [{ artifact_id: "test-run-002" }],
            notes: "Unit tests pass",
          },
        ],
        commands_run: ["npm run typecheck", "npm test"],
        environment: {
          operating_system: "linux",
          runtime_versions: { node: "22.0.0" },
          dependency_lock_hash: null,
        },
        result: "passed",
      },
    });
    const result = runDsf({ DSF_REPLAY_ENVELOPE: envelopePath }, "dispatch", "04", "--feature=dsf-v0", `--cwd=${dir}`);
    assert.equal(result.status, 0, `expected exit 0; got ${result.status}\nstderr: ${result.stderr}\nstdout: ${result.stdout}`);
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "transition");
    assert.equal(summary.transition_id, "T20");
    assert.equal(summary.from_state, "ready-for-verify");
    assert.equal(summary.to_state, "awaiting-human-decision");
    const ticketPath = join(dir, ".scratch", "dsf-v0", "issues", "04-verify-test.md");
    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: awaiting-human-decision/m);
    const eventsRaw = after.split(/##\s+Audit\s*$/m)[1];
    const events = eventsRaw !== undefined
      ? eventsRaw.trim().split(/\r?\n/).filter((l: string) => l.length > 0).map((l: string) => JSON.parse(l))
      : [];
    assert.equal(events.length, 2, `expected 2 audit events (seeded T11 + new T20); got ${events.length}`);
    const event = events[1] as Record<string, unknown>;
    assert.equal(event.event_type, "transition");
    assert.equal(event.transition_id, "T20");
    assert.equal(event.from_state, "ready-for-verify");
    assert.equal(event.to_state, "awaiting-human-decision");
    assert.equal(event.actor_type, "agent");
    assert.equal(event.actor_id, "dsf-verify");
    assertNoWorkflowResidue(dir);
  } finally {
    cleanupTempWorktrees();
  }
});
// Ticket 09: merge role migrated to deterministic LangGraph subgraph.
test("replay: dsf dispatch 05 drives the merge LangGraph subgraph and lands T28 (canned merge envelope)", () => {
  const dir = makeTempWorktree();
  try {
    writeTicket(
      dir,
      `Status: ready-to-merge\n\n# 05\n\n## Audit\n{"event_id":"e1","ticket_id":".scratch/dsf-v0/issues/05","operation_id":"op-impl-1","event_type":"transition","transition_id":"T11","from_state":"ready-to-implement","to_state":"ready-for-ci","actor_type":"agent","actor_id":"dsf-implement","reason":"implemented feature [commit: abc123def4567890abc123def4567890abc123de; spec 1.0.0; acceptance criteria 1.0.0]","evidence_refs":[{"artifact_id":"commit-abc123def4567890abc123def4567890abc123de"}],"timestamp":"2026-09-18T12:00:00Z"}\n{"event_id":"e2","ticket_id":".scratch/dsf-v0/issues/05","operation_id":"op-review-1","event_type":"transition","transition_id":"T18","from_state":"ready-for-review","to_state":"ready-for-verify","actor_type":"agent","actor_id":"dsf-review","reason":"review approved [review_artifact: review-001]","evidence_refs":[{"artifact_id":"review-001"}],"timestamp":"2026-09-18T12:00:01Z"}\n{"event_id":"e3","ticket_id":".scratch/dsf-v0/issues/05","operation_id":"op-verify-1","event_type":"transition","transition_id":"T20","from_state":"ready-for-verify","to_state":"awaiting-human-decision","actor_type":"agent","actor_id":"dsf-verify","reason":"verification passed [verification_artifact: verification-001]","evidence_refs":[{"artifact_id":"verification-001"}],"timestamp":"2026-09-18T12:00:02Z"}\n{"event_id":"e4","ticket_id":".scratch/dsf-v0/issues/05","operation_id":"op-answer-1","event_type":"transition","transition_id":"T26","from_state":"awaiting-human-decision","to_state":"ready-to-merge","actor_type":"human","actor_id":"human-answer-gate","reason":"human approves merge [approval: approval-001]","evidence_refs":[{"artifact_id":"approval-001"}],"timestamp":"2026-09-18T12:00:03Z"}\n`,
      "dsf-v0",
      "05",
      "merge-test",
    );
    const envelopePath = writeCannedEnvelope(dir, {
      operation_id: "op-replay-merge-01",
      ticket_id: ".scratch/dsf-v0/issues/05",
      agent: "dsf-merge",
      status: "succeeded",
      proposed_state: "done",
      current_state_observed: "ready-to-merge",
      reason: "merged feat/ticket-05 into main",
      output_artifacts: [{
        artifact_id: "merge-def4567890abcdef1234567890abcdef12345678",
        type: "merge-record",
        uri: "refs/heads/main",
        sha: "def4567890abcdef1234567890abcdef12345678",
        created_at: "2026-09-18T12:00:00Z",
      }],
      evidence_refs: [{ artifact_id: "merge-def4567890abcdef1234567890abcdef12345678" }],
      warnings: [],
      errors: [],
      created_at: "2026-09-18T12:00:00Z",
      kind: "merge",
      merge_analysis: {
        result: "merged",
        source_branch: "feat/ticket-05",
        target_branch: "main",
        approved_commit_sha: "abc123def4567890abc123def4567890abc123de",
        merge_strategy: "merge",
        guard_checks: [
          { guard: "target_branch_correct", status: "passed", notes: "target branch is main" },
          { guard: "approved_commit_current", status: "passed", notes: "approved commit is current" },
          { guard: "human_merge_approval_valid", status: "passed", notes: "human approval is valid" },
          { guard: "review_approval_valid", status: "passed", notes: "review approval is valid" },
          { guard: "verification_evidence_valid", status: "passed", notes: "verification evidence is valid" },
          { guard: "no_unresolved_blocking_findings", status: "passed", notes: "no unresolved blocking findings" },
          { guard: "merge_strategy_authorized", status: "passed", notes: "merge strategy is authorized" },
          { guard: "branch_protection_satisfied", status: "passed", notes: "branch protection satisfied" },
        ],
        conflict_detected: false,
        merge_record: {
          ticket_id: ".scratch/dsf-v0/issues/05",
          source_branch: "feat/ticket-05",
          target_branch: "main",
          approved_commit_sha: "abc123def4567890abc123def4567890abc123de",
          merge_commit_sha: "def4567890abcdef1234567890abcdef12345678",
          merge_strategy: "merge",
          merged_at: "2026-09-18T12:00:00Z",
          verification_artifact_id: "verification-001",
          review_artifact_id: "review-001",
          human_approval_id: "approval-001",
        },
        reason: "merged feat/ticket-05 into main",
      },
    });
    const result = runDsf({ DSF_REPLAY_ENVELOPE: envelopePath }, "dispatch", "05", "--feature=dsf-v0", `--cwd=${dir}`);
    assert.equal(result.status, 0, `expected exit 0; got ${result.status}\nstderr: ${result.stderr}\nstdout: ${result.stdout}`);
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "transition");
    assert.equal(summary.transition_id, "T28");
    assert.equal(summary.from_state, "ready-to-merge");
    assert.equal(summary.to_state, "done");
    const ticketPath = join(dir, ".scratch", "dsf-v0", "issues", "05-merge-test.md");
    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: done/m);
    const eventsRaw = after.split(/##\s+Audit\s*$/m)[1];
    const events = eventsRaw !== undefined
      ? eventsRaw.trim().split(/\r?\n/).filter((l: string) => l.length > 0).map((l: string) => JSON.parse(l))
      : [];
    assert.equal(events.length, 5, `expected 5 audit events (seeded T11+T18+T20+T26 + new T28); got ${events.length}`);
    const event = events[4] as Record<string, unknown>;
    assert.equal(event.event_type, "transition");
    assert.equal(event.transition_id, "T28");
    assert.equal(event.from_state, "ready-to-merge");
    assert.equal(event.to_state, "done");
    assert.equal(event.actor_type, "agent");
    assert.equal(event.actor_id, "dsf-merge");
    assertNoWorkflowResidue(dir);
  } finally {
    cleanupTempWorktrees();
  }
});
// Ticket 10: ci role migrated to deterministic LangGraph subgraph.
test("replay: dsf dispatch 06 drives the ci LangGraph subgraph and lands T13 (canned ci envelope)", () => {
  const dir = makeTempWorktree();
  try {
    writeTicket(
      dir,
      `Status: ready-for-ci\n\n# 06\n\n## Audit\n{"event_id":"e1","ticket_id":".scratch/dsf-v0/issues/06","operation_id":"op-impl-1","event_type":"transition","transition_id":"T11","from_state":"ready-to-implement","to_state":"ready-for-ci","actor_type":"agent","actor_id":"dsf-implement","reason":"implemented feature [commit: abc123def4567890abc123def4567890abc123de; spec 1.0.0; acceptance criteria 1.0.0]","evidence_refs":[{"artifact_id":"commit-abc123def4567890abc123def4567890abc123de"}],"timestamp":"2026-09-18T12:00:00Z"}\n`,
      "dsf-v0",
      "06",
      "ci-test",
    );
    const envelopePath = writeCannedEnvelope(dir, {
      operation_id: "op-replay-ci-01",
      ticket_id: ".scratch/dsf-v0/issues/06",
      agent: "dsf-orchestrator",
      status: "succeeded",
      proposed_state: "ready-for-review",
      current_state_observed: "ready-for-ci",
      reason: "ci passed",
      output_artifacts: [{
        artifact_id: "ci-build-log-001",
        type: "build-log",
        uri: "file:///tmp/build.log",
        content_sha256: "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
        created_at: "2026-09-18T12:00:00Z",
      }],
      evidence_refs: [{ artifact_id: "ci-build-log-001" }],
      warnings: [],
      errors: [],
      created_at: "2026-09-18T12:00:00Z",
      kind: "ci",
      ci_analysis: {
        result: "passed",
        failure_classification: null,
        reason: "all 2 steps passed",
        steps: [
          {
            name: "typecheck",
            command: "npm run typecheck",
            kind: "static-analysis",
            ok: true,
            exit_code: 0,
            stdout: "",
            stderr: "",
            duration_ms: 1000,
          },
          {
            name: "test",
            command: "npm test",
            kind: "test",
            ok: true,
            exit_code: 0,
            stdout: "2 passing",
            stderr: "",
            duration_ms: 2000,
          },
        ],
      },
    });
    const result = runDsf({ DSF_REPLAY_ENVELOPE: envelopePath }, "dispatch", "06", "--feature=dsf-v0", `--cwd=${dir}`);
    assert.equal(result.status, 0, `expected exit 0; got ${result.status}\nstderr: ${result.stderr}\nstdout: ${result.stdout}`);
    const summary = JSON.parse(result.stdout.trim());
    assert.equal(summary.kind, "transition");
    assert.equal(summary.transition_id, "T13");
    assert.equal(summary.from_state, "ready-for-ci");
    assert.equal(summary.to_state, "ready-for-review");
    const ticketPath = join(dir, ".scratch", "dsf-v0", "issues", "06-ci-test.md");
    const after = readFileSync(ticketPath, "utf8");
    assert.match(after, /^Status: ready-for-review/m);
    const eventsRaw = after.split(/##\s+Audit\s*$/m)[1];
    const events = eventsRaw !== undefined
      ? eventsRaw.trim().split(/\r?\n/).filter((l: string) => l.length > 0).map((l: string) => JSON.parse(l))
      : [];
    assert.equal(events.length, 2, `expected 2 audit events (seeded T11 + new T13); got ${events.length}`);
    const event = events[1] as Record<string, unknown>;
    assert.equal(event.event_type, "transition");
    assert.equal(event.transition_id, "T13");
    assert.equal(event.from_state, "ready-for-ci");
    assert.equal(event.to_state, "ready-for-review");
    assert.equal(event.actor_type, "agent");
    assert.equal(event.actor_id, "dsf-orchestrator");
    assertNoWorkflowResidue(dir);
  } finally {
    cleanupTempWorktrees();
  }
});
