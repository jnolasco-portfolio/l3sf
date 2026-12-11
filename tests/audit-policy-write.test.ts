import { test } from "node:test";
import assert from "node:assert/strict";

import {
  parseAuditLog,
  validateAuditEvent,
  AUDIT_EVENT_TYPES,
  type AuditEvent,
} from "../lib/audit-log.ts";

// New audit event_type "policy_write" (ADR-0025). Emitted by the l3sf policy
// verb when it writes or clears a ticket's Policy: field. Carries the
// directive, scope, and matching ticket ids in the reason field.

test("AUDIT_EVENT_TYPES includes policy_write", () => {
  assert.ok(
    (AUDIT_EVENT_TYPES as readonly string[]).includes("policy_write"),
    "policy_write must be a valid AUDIT_EVENT_TYPES value",
  );
});

test("validateAuditEvent accepts a policy_write event", () => {
  const event: AuditEvent = {
    event_id: "pw-001",
    ticket_id: "01-envelope-policy-schema",
    event_type: "policy_write",
    transition_id: "",
    from_state: "",
    to_state: "",
    actor_type: "agent",
    actor_id: "l3sf-policy-verb",
    operation_id: "op-2026-10-06-policy-write-001",
    reason:
      "directive='auto merge all docs tickets from feature xyz'; " +
      "scope=.scratch/auto-policy/issues; " +
      "policy={auto_merge:true, auto_approve_spec:false}",
    evidence_refs: [{ artifact_id: "ticket:01-envelope-policy-schema" }],
    timestamp: "2026-10-06T17:30:00Z",
  };
  assert.equal(validateAuditEvent(event), true);
});

test("parseAuditLog round-trips a policy_write event", () => {
  const json = JSON.stringify({
    event_id: "pw-001",
    ticket_id: "01-envelope-policy-schema",
    event_type: "policy_write",
    transition_id: "",
    from_state: "",
    to_state: "",
    actor_type: "agent",
    actor_id: "l3sf-policy-verb",
    operation_id: "op-2026-10-06-policy-write-001",
    reason: "directive=...; policy={auto_merge:true}",
    evidence_refs: [{ artifact_id: "ticket:01" }],
    timestamp: "2026-10-06T17:30:00Z",
  });
  const result = parseAuditLog(json);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.events.length, 1);
    assert.equal(result.events[0]!.event_type, "policy_write");
  }
});
