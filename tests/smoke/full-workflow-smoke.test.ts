// End-to-end happy path smoke test (ticket 05 item 6) — the v0 acceptance
// criterion. Drives ONE ticket from `needs-triage` to `done` through the real
// CLI seam (`tsx bin/l3sf.ts`): `l3sf dispatch <NN>` for the six Sub-agent steps
// and `l3sf answer-gate <NN>` for both human gates. Every dispatch resolves to a
// canned envelope emitted by the mock opencode replay harness
// (`tests/engine/replay-driver.mjs` reading
// `tests/smoke/canned-envelopes/happy-path.json`), so the whole run needs no
// LLM, no network, and no real opencode binary. See tests/smoke/README.md.
//
// The library-level gate-bypass coverage (orchestrator envelopes that claim a
// crossing transition without approval evidence) lives in the decision
// procedure's own tests (`tests/orchestrator-decide.test.ts`). The smoke keeps
// the CLI-level guarantee instead: `l3sf dispatch` refuses to advance a gated
// ticket at either human-gate state, so a gate cannot be crossed through the
// only quiet automatable seam.

import { test } from "node:test";
import assert from "node:assert/strict";

import { validateAuditEvent } from "../../lib/audit-log.ts";
import {
  assertNoWorkflowResidue,
  cleanupTempWorktrees,
  copyReplayScript,
  makeTempWorktree,
  readTicketIn,
  runL3sf,
  runHappyPath,
  replayEnv,
  seedFreshTicket,
  seedTicketAt,
} from "./l3sf-workflow.ts";

const T26_GATE_STATE = "awaiting-human-decision";
const T08_GATE_STATE = "spec-awaiting-human";

test("smoke: one ticket driven needs-triage -> done through the CLI, all six Sub-agents and both human gates", () => {
  const dir = makeTempWorktree();
  try {
    seedFreshTicket(dir);
    const script = copyReplayScript(dir);

    // The nine-step walk lives in l3sf-workflow.ts (shared with the engine
    // replay test); the smoke asserts the CLI-level end state it produces.
    const done = runHappyPath(dir, script);

    // --- The v0 acceptance: a done ticket with a complete, valid audit ---
    // Ticket 11: the replayed implement (T11) and review (T18) dispatches
    // each append one guard-skip note, interleaved after their
    // transitions; transition assertions filter to event_type transition.
    assert.equal(done.status, "done");
    const transitions = done.auditEvents.filter(
      (e) => e.event_type === "transition",
    );
    const skipNotes = done.auditEvents.filter(
      (e) => e.event_type === "note" && e.reason.includes("guard skipped"),
    );
    // Two implement guards skip under replay (newness + commit completeness),
    // each with its own skip note.
    assert.equal(skipNotes.length, 2, "one guard-skip note per skipped implement guard (ticket 12: staleness guard is live under replay)");
    assert.equal(transitions.length, 9);
    assert.deepEqual(
      transitions.map((e) => e.transition_id),
      ["T02", "T06", "T08", "T11", "T13", "T18", "T20", "T26", "T28"],
      "the audit history must cover every transition in order",
    );
    assert.deepEqual(
      transitions.map((e) => e.from_state),
      [
        "needs-triage",
        "ready-to-spec",
        T08_GATE_STATE,
        "ready-to-implement",
        "ready-for-ci",
        "ready-for-review",
        "ready-for-verify",
        T26_GATE_STATE,
        "ready-to-merge",
      ],
    );
    assert.deepEqual(
      transitions.map((e) => e.to_state),
      [
        "ready-to-spec",
        T08_GATE_STATE,
        "ready-to-implement",
        "ready-for-ci",
        "ready-for-review",
        "ready-for-verify",
        T26_GATE_STATE,
        "ready-to-merge",
        "done",
      ],
    );
    for (const event of done.auditEvents) {
      assert.ok(
        validateAuditEvent(event),
        `audit event '${event.event_id}' failed schema validation`,
      );
    }

    // Both human gates are real: crossed by a human actor, and their evidence
    // references the approval artifacts the gate machinery recorded (the merge
    // approval id was generated at answer-gate runtime, so it must be present
    // rather than a fixed fixture value).
    assert.equal(transitions[2]?.actor_type, "human");
    assert.equal(transitions[7]?.actor_type, "human");
    assert.equal(transitions[2]?.evidence_refs.length, 1);
    assert.ok(
      typeof transitions[2]?.evidence_refs[0]?.artifact_id === "string" &&
        (transitions[2]?.evidence_refs[0]?.artifact_id as string).length > 0,
    );
    assert.ok(
      typeof transitions[7]?.evidence_refs[0]?.artifact_id === "string" &&
        (transitions[7]?.evidence_refs[0]?.artifact_id as string).length > 0,
    );

    // The ticket file itself carries the final Status, and the run leaves no
    // atomic-write residue or stray replay cursor in the worktree.
    assert.equal(
      readTicketIn(dir).status,
      "done",
      "the ticket file must read Status: done after the run",
    );
    assertNoWorkflowResidue(dir);
  } finally {
    cleanupTempWorktrees();
  }
});

test("smoke: the refinement approval gate cannot be crossed via l3sf dispatch", () => {
  const dir = makeTempWorktree();
  try {
    seedTicketAt(dir, T08_GATE_STATE);
    const script = copyReplayScript(dir);

    const result = runL3sf(
      replayEnv(script),
      "dispatch",
      "01",
      "--feature=l3sf-v0",
      `--cwd=${dir}`,
    );

    assert.equal(
      result.status,
      1,
      `dispatch at the refinement gate must exit 1; got ${result.status}\n` +
        `stderr: ${result.stderr}\nstdout: ${result.stdout}`,
    );
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_NOT_DISPATCHABLE");
    assert.match(parsed.message, new RegExp(T08_GATE_STATE.replace(/-/g, "\\-")));
    assert.match(parsed.message, /l3sf answer-gate/);

    const ticket = readTicketIn(dir);
    assert.equal(ticket.status, T08_GATE_STATE, "a bypass attempt must not advance the ticket");
    assert.equal(ticket.auditEvents.length, 0, "no event may be recorded for a refusal");
  } finally {
    cleanupTempWorktrees();
  }
});

test("smoke: the merge approval gate cannot be crossed via l3sf dispatch", () => {
  const dir = makeTempWorktree();
  try {
    seedTicketAt(dir, T26_GATE_STATE);
    const script = copyReplayScript(dir);

    const result = runL3sf(
      replayEnv(script),
      "dispatch",
      "01",
      "--feature=l3sf-v0",
      `--cwd=${dir}`,
    );

    assert.equal(
      result.status,
      1,
      `dispatch at the merge gate must exit 1; got ${result.status}\n` +
        `stderr: ${result.stderr}\nstdout: ${result.stdout}`,
    );
    const parsed = JSON.parse(result.stderr.trim().split("\n")[0] ?? "{}");
    assert.equal(parsed.refusalCode, "TICKET_NOT_DISPATCHABLE");
    assert.match(parsed.message, new RegExp(T26_GATE_STATE.replace(/-/g, "\\-")));
    assert.match(parsed.message, /l3sf answer-gate/);

    const ticket = readTicketIn(dir);
    assert.equal(ticket.status, T26_GATE_STATE);
    assert.equal(ticket.auditEvents.length, 0);
  } finally {
    cleanupTempWorktrees();
  }
});