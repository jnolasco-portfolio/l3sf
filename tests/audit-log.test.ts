import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ACTOR_TYPES,
  AUDIT_EVENT_TYPES,
  appendAuditEvent,
  formatAuditSection,
  parseAuditLog,
  serializeAuditEvent,
  validateAuditEvent,
  type AuditEvent,
} from "../lib/audit-log.ts";

function makeEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    event_id: "evt-001",
    ticket_id: ".scratch/dsf-v0/issues/01-x.md",
    event_type: "transition",
    transition_id: "T01",
    from_state: "needs-triage",
    to_state: "needs-info",
    actor_type: "orchestrator",
    actor_id: "dsf-orchestrator",
    operation_id: "op-001",
    reason: "Missing information",
    evidence_refs: [{ artifact_id: "art-1" }],
    timestamp: "2025-01-01T00:00:00Z",
    ...overrides,
  };
}

test("AUDIT_EVENT_TYPES contains the canonical event types", () => {
  // ADR-0025 extends the canonical set with "policy_write" emitted by the
  // dsf policy verb. The three original kinds remain.
  assert.deepEqual(
    [...AUDIT_EVENT_TYPES].sort(),
    ["note", "policy_write", "rejection", "transition"],
  );
});

test("ACTOR_TYPES contains the four canonical actor types", () => {
  assert.deepEqual(
    [...ACTOR_TYPES].sort(),
    ["agent", "human", "orchestrator", "system"],
  );
});

test("validateAuditEvent: accepts a well-formed event", () => {
  const event = makeEvent();
  assert.equal(validateAuditEvent(event), true);
});

test("validateAuditEvent: rejects a non-object", () => {
  assert.equal(validateAuditEvent(null), false);
  assert.equal(validateAuditEvent("string"), false);
  assert.equal(validateAuditEvent(42), false);
  assert.equal(validateAuditEvent([]), false);
});

test("validateAuditEvent: rejects when event_id is missing or empty", () => {
  assert.equal(validateAuditEvent(makeEvent({ event_id: "" })), false);
  assert.equal(validateAuditEvent(makeEvent({ event_id: undefined as never })), false);
});

test("validateAuditEvent: rejects when event_type is invalid", () => {
  assert.equal(validateAuditEvent(makeEvent({ event_type: "unknown" as never })), false);
});

test("validateAuditEvent: rejects when actor_type is invalid", () => {
  assert.equal(validateAuditEvent(makeEvent({ actor_type: "robot" as never })), false);
});

test("validateAuditEvent: rejects when evidence_refs contains an invalid ref", () => {
  assert.equal(
    validateAuditEvent(
      makeEvent({ evidence_refs: [{ artifact_id: "" }] }),
    ),
    false,
  );
  assert.equal(
    validateAuditEvent(
      makeEvent({ evidence_refs: [{ artifact_id: 42 as never }] }),
    ),
    false,
  );
});

test("serializeAuditEvent: produces a single JSON line", () => {
  const line = serializeAuditEvent(makeEvent());
  assert.ok(!line.includes("\n"));
  JSON.parse(line); // throws if not parseable JSON
});

test("parseAuditLog: parses a single-line log", () => {
  const event = makeEvent();
  const log = serializeAuditEvent(event);
  const parsed = parseAuditLog(log);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.events.length, 1);
    assert.deepEqual(parsed.events[0], event);
  }
});

test("parseAuditLog: parses a multi-line log with blank lines", () => {
  const a = makeEvent({ event_id: "a" });
  const b = makeEvent({ event_id: "b" });
  const c = makeEvent({ event_id: "c" });
  const log = [serializeAuditEvent(a), "", serializeAuditEvent(b), serializeAuditEvent(c)].join("\n");
  const parsed = parseAuditLog(log);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.events.length, 3);
    assert.deepEqual(parsed.events.map((e) => e.event_id), ["a", "b", "c"]);
  }
});

test("parseAuditLog: returns issues for malformed lines but skips empty ones", () => {
  const a = makeEvent({ event_id: "a" });
  const log = `${serializeAuditEvent(a)}\nnot json\n`;
  const parsed = parseAuditLog(log);
  assert.equal(parsed.ok, false);
  if (!parsed.ok) {
    assert.equal(parsed.issues.length, 1);
    assert.match(parsed.issues[0]?.message ?? "", /JSON/);
  }
});

test("parseAuditLog: returns issues for lines that fail schema validation", () => {
  const log = JSON.stringify({ event_id: "x" });
  const parsed = parseAuditLog(log);
  assert.equal(parsed.ok, false);
  if (!parsed.ok) {
    assert.equal(parsed.issues.length, 1);
    assert.match(parsed.issues[0]?.message ?? "", /schema/);
  }
});

test("formatAuditSection: empty list returns an empty string", () => {
  assert.equal(formatAuditSection([]), "");
});

test("formatAuditSection: one event per line with a trailing newline", () => {
  const a = makeEvent({ event_id: "a" });
  const b = makeEvent({ event_id: "b" });
  const section = formatAuditSection([a, b]);
  const lines = section.split("\n");
  assert.equal(lines[0], serializeAuditEvent(a));
  assert.equal(lines[1], serializeAuditEvent(b));
  assert.equal(lines[2], "");
});

test("appendAuditEvent: empty section starts the audit block", () => {
  const event = makeEvent({ event_id: "first" });
  const section = appendAuditEvent("", event);
  assert.equal(section, `${serializeAuditEvent(event)}\n`);
});

test("appendAuditEvent: appends after a section that already ends with newline", () => {
  const a = makeEvent({ event_id: "a" });
  const b = makeEvent({ event_id: "b" });
  const start = formatAuditSection([a]);
  const updated = appendAuditEvent(start, b);
  const parsed = parseAuditLog(updated);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.deepEqual(parsed.events.map((e) => e.event_id), ["a", "b"]);
  }
});

test("appendAuditEvent: handles a section without trailing newline", () => {
  const a = makeEvent({ event_id: "a" });
  const b = makeEvent({ event_id: "b" });
  const start = serializeAuditEvent(a);
  const updated = appendAuditEvent(start, b);
  const parsed = parseAuditLog(updated);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.deepEqual(parsed.events.map((e) => e.event_id), ["a", "b"]);
  }
});