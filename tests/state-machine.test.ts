import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ACTIVE_STATES,
  PHASE_1_STATES,
  TERMINAL_STATES,
  TICKET_STATES,
  TRANSITIONS,
  findLegalTransition,
  findTransitionByFromTo,
  findTransitionById,
  isActiveState,
  isTerminalState,
  isTicketState,
  legalTransitionsFrom,
  type TicketState,
} from "../lib/state-machine.ts";

test("TICKET_STATES contains exactly the 13 canonical states", () => {
  assert.equal(TICKET_STATES.length, 13);
  for (const state of [
    "needs-triage",
    "needs-info",
    "ready-to-spec",
    "spec-awaiting-human",
    "ready-to-implement",
    "ready-for-ci",
    "ready-for-review",
    "ready-for-verify",
    "awaiting-human-decision",
    "ready-to-merge",
    "done",
    "blocked",
    "wontfix",
  ]) {
    assert.ok(
      (TICKET_STATES as readonly string[]).includes(state),
      `expected '${state}' to be in TICKET_STATES`,
    );
  }
});

test("TERMINAL_STATES contains exactly done and wontfix", () => {
  assert.deepEqual([...TERMINAL_STATES].sort(), ["done", "wontfix"]);
});

test("ACTIVE_STATES does not include blocked, wontfix, or done", () => {
  for (const state of ["blocked", "wontfix", "done"]) {
    assert.ok(
      !(ACTIVE_STATES as readonly string[]).includes(state),
      `expected '${state}' NOT to be active`,
    );
  }
});

test("PHASE_1_STATES excludes blocked", () => {
  assert.ok(
    !(PHASE_1_STATES as readonly string[]).includes("blocked"),
    "expected 'blocked' NOT to be in PHASE_1_STATES",
  );
});

test("isTicketState: true for known states, false otherwise", () => {
  assert.equal(isTicketState("needs-triage"), true);
  assert.equal(isTicketState("done"), true);
  assert.equal(isTicketState("blocked"), true);
  assert.equal(isTicketState("not-a-state"), false);
  assert.equal(isTicketState(""), false);
});

test("isTerminalState: true only for done and wontfix", () => {
  assert.equal(isTerminalState("done"), true);
  assert.equal(isTerminalState("wontfix"), true);
  assert.equal(isTerminalState("blocked"), false);
  assert.equal(isTerminalState("needs-triage"), false);
});

test("isActiveState: true for active states, false otherwise", () => {
  assert.equal(isActiveState("needs-triage"), true);
  assert.equal(isActiveState("ready-to-implement"), true);
  assert.equal(isActiveState("ready-to-merge"), true);
  assert.equal(isActiveState("blocked"), false);
  assert.equal(isActiveState("done"), false);
  assert.equal(isActiveState("wontfix"), false);
});

test("TRANSITIONS: every entry has phase1 flag set", () => {
  for (const t of TRANSITIONS) {
    assert.ok(typeof t.phase1 === "boolean", `transition ${t.id} missing phase1 flag`);
  }
});

test("TRANSITIONS: every transition ID is unique", () => {
  const ids = new Set<string>();
  for (const t of TRANSITIONS) {
    assert.ok(!ids.has(t.id), `duplicate transition ID ${t.id}`);
    ids.add(t.id);
  }
});

test("TRANSITIONS: every transition's from/to is a known ticket state", () => {
  for (const t of TRANSITIONS) {
    assert.ok(
      isTicketState(t.from),
      `transition ${t.id} has unknown from state '${t.from}'`,
    );
    assert.ok(
      isTicketState(t.to),
      `transition ${t.id} has unknown to state '${t.to}'`,
    );
  }
});

test("TRANSITIONS: Phase 2 transitions T04/T15/T22/T30 are marked phase1", () => {
  const blockedInvolved = TRANSITIONS.filter(
    (t) => t.to === "blocked" || t.from === "blocked",
  );
  assert.ok(blockedInvolved.length > 0);
  for (const t of blockedInvolved) {
    assert.equal(t.phase1, true, `transition ${t.id} involves blocked but is NOT marked phase1`);
  }
});

test("TRANSITIONS: T01 = needs-triage -> needs-info, phase1", () => {
  const t = findTransitionById("T01");
  assert.ok(t !== null);
  assert.equal(t.from, "needs-triage");
  assert.equal(t.to, "needs-info");
  assert.equal(t.phase1, true);
});

test("TRANSITIONS: T05 = needs-info -> needs-triage, phase1", () => {
  const t = findTransitionById("T05");
  assert.ok(t !== null);
  assert.equal(t.from, "needs-info");
  assert.equal(t.to, "needs-triage");
  assert.equal(t.phase1, true);
});

test("TRANSITIONS: T28 = ready-to-merge -> done, phase1", () => {
  const t = findTransitionById("T28");
  assert.ok(t !== null);
  assert.equal(t.from, "ready-to-merge");
  assert.equal(t.to, "done");
  assert.equal(t.phase1, true);
});

test("findTransitionById: returns null for unknown ID", () => {
  assert.equal(findTransitionById("T99" as never), null);
});

test("findTransitionByFromTo: returns the matching transition", () => {
  const t = findTransitionByFromTo("needs-triage", "needs-info");
  assert.ok(t !== null);
  assert.equal(t.id, "T01");
});

test("findTransitionByFromTo: returns null for non-existent pair", () => {
  const t = findTransitionByFromTo("needs-triage", "done");
  assert.equal(t, null);
});

test("findLegalTransition: phase1Only includes blocked transitions in Phase 2", () => {
  const t = findTransitionByFromTo("needs-triage", "blocked");
  assert.ok(t !== null, "test setup: T04 should exist as a phase1 transition");
  const legal = findLegalTransition("needs-triage", "blocked", true);
  assert.ok(legal !== null, "T04 must be reachable in phase 1 (per the Phase 2 commit ac63f71)");
  assert.equal(legal.id, "T04");
});

test("findLegalTransition: phase1Only includes blocked transitions", () => {
  const t = findLegalTransition("needs-triage", "blocked", true);
  assert.ok(t !== null);
  assert.equal(t.phase1, true);
});

test("legalTransitionsFrom: Phase 1 transitions from needs-triage include blocked", () => {
  const ts = legalTransitionsFrom("needs-triage", true);
  const ids = ts.map((t) => t.id);
  assert.deepEqual(ids.sort(), ["T01", "T02", "T03", "T04"]);
});

test("legalTransitionsFrom: Phase 1 transitions from ready-to-merge include blocked", () => {
  const ts = legalTransitionsFrom("ready-to-merge", true);
  const ids = ts.map((t) => t.id);
  assert.deepEqual(ids.sort(), ["T28", "T29", "T30"]);
});

test("legalTransitionsFrom: Phase 2 view from needs-triage includes blocked transitions", () => {
  const ts = legalTransitionsFrom("needs-triage", false);
  const ids = ts.map((t) => t.id);
  assert.ok(ids.includes("T04"), `expected T04 in ${ids.join(",")}`);
});

test("legalTransitionsFrom: done and wontfix have no outgoing transitions", () => {
  const fromDone = legalTransitionsFrom("done", false);
  const fromWontfix = legalTransitionsFrom("wontfix", false);
  assert.equal(fromDone.length, 0);
  assert.equal(fromWontfix.length, 0);
});

test("TRANSITIONS: every active state has at least one outgoing Phase 1 transition", () => {
  for (const state of ACTIVE_STATES) {
    const ts = legalTransitionsFrom(state as TicketState, true);
    assert.ok(
      ts.length > 0,
      `expected at least one Phase 1 transition from '${state}'`,
    );
  }
});