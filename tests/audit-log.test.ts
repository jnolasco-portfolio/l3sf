import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ACTOR_TYPES,
  AUDIT_EVENT_TYPES,
  appendAuditEvent,
  canonicalTicketId,
  formatAuditSection,
  parseAuditLog,
  serializeAuditEvent,
  validateAuditEvent,
  type AuditEvent,
} from "../lib/audit-log.ts";

function makeEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    event_id: "evt-001",
    ticket_id: ".scratch/l3sf-v0/issues/01-x.md",
    event_type: "transition",
    transition_id: "T01",
    from_state: "needs-triage",
    to_state: "needs-info",
    actor_type: "orchestrator",
    actor_id: "l3sf-orchestrator",
    operation_id: "op-001",
    reason: "Missing information",
    evidence_refs: [{ artifact_id: "art-1" }],
    timestamp: "2025-01-01T00:00:00Z",
    ...overrides,
  };
}

test("AUDIT_EVENT_TYPES contains the canonical event types", () => {
  // ADR-0025 extends the canonical set with "policy_write" emitted by the
  // l3sf policy verb. The three original kinds remain.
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

test("canonicalTicketId: strips the workspace root to a .scratch/-anchored path", () => {
  // QA r3 Bug 06 part (b): the dispatch decision path recorded the issue
  // index's `relativePath` while the note/answer-gate writers recorded
  // whichever path they were handed (often absolute). Normalizing through
  // the path itself makes every writer agree.
  assert.equal(
    canonicalTicketId("/home/me/repo/.scratch/foo/issues/01-x.md"),
    ".scratch/foo/issues/01-x.md",
  );
  assert.equal(
    canonicalTicketId("/tmp/qa-todo-app/.scratch/foo/issues/06-thing.md"),
    ".scratch/foo/issues/06-thing.md",
  );
  assert.equal(
    canonicalTicketId(".scratch/foo/issues/01-x.md"),
    ".scratch/foo/issues/01-x.md",
  );
});

test("canonicalTicketId: normalizes Windows-style separators and preserves non-ticket paths", () => {
  // QA r3 Bug 06 part (b): paths emitted by Node on Windows use
  // backslashes. Audit events should still join on the canonical form.
  assert.equal(
    canonicalTicketId("C:\\repos\\x\\.scratch\\foo\\issues\\01-x.md"),
    ".scratch/foo/issues/01-x.md",
  );
  // Paths that do not contain a `.scratch/` segment are returned unchanged
  // (with separators normalized to `/`), so this is a safe identity for
  // non-ticket paths.
  assert.equal(canonicalTicketId("/etc/hosts"), "/etc/hosts");
  assert.equal(canonicalTicketId("a\\b\\c"), "a/b/c");
});
// --- the model that produced a dispatch (ticket
// `implementation-ground-truth/03`) ---------------------------------------
//
// The route is more than a model id, but the id is what the engine can
// record without asking the server. The field is optional, so an event
// written before this change still parses.

test("audit-log: an event without a model still validates", () => {
  assert.equal(validateAuditEvent(makeEvent()), true);
});

test("audit-log: an event carrying a model validates and round-trips", () => {
  const event = makeEvent({ model: "Ornith-1.5-35B-A3B-GGUF-Q4_K_M" });
  assert.equal(validateAuditEvent(event), true);
  const parsed = parseAuditLog(serializeAuditEvent(event));
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.events[0]!.model, "Ornith-1.5-35B-A3B-GGUF-Q4_K_M");
  }
});

test("audit-log: an event with an empty model is rejected", () => {
  assert.equal(
    validateAuditEvent({ ...makeEvent(), model: "" }),
    false,
    "a model id must be non-empty when it is present",
  );
});
