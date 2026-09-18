import { test } from "node:test";
import assert from "node:assert/strict";

import {
  classifyIntake,
  hasOrphanAuditEvents,
  intake,
  intakeAuditEvent,
  isWayfinderTicket,
  resolveMirrorPath,
} from "../lib/orchestrator-intake.ts";

test("isWayfinderTicket returns true for a body carrying all three wayfinder signatures", () => {
  const body = [
    "Type: research",
    "Status: claimed",
    "Blocked by: 01, 02",
    "",
    "# Question",
    "What do we think about X?",
    "",
  ].join("\n");
  assert.equal(isWayfinderTicket(body), true);
});

test("isWayfinderTicket returns false when Blocked by: is far from the top", () => {
  const body = [
    "Type: research",
    "Status: claimed",
    "",
    "lots of prose padding",
    "more prose padding",
    "even more prose padding",
    "yet more prose padding here",
    "",
    "Blocked by: 01",
  ].join("\n");
  assert.equal(isWayfinderTicket(body), false);
});

test("isWayfinderTicket returns false when Status: uses a non-wayfinder value like 'wontfix'", () => {
  const body = [
    "Type: research",
    "Status: wontfix",
    "Blocked by: 01, 02",
  ].join("\n");
  assert.equal(isWayfinderTicket(body), false);
});

test("hasOrphanAuditEvents returns true when a body has audit-event JSON but no ## Audit heading", () => {
  const body = [
    "Status: needs-triage",
    "",
    "Some ticket body",
    "",
    '{"event_id":"1","event_type":"transition","actor_type":"orchestrator","timestamp":"2026-09-17T00:00:00Z","transition_id":"T02"}',
    "",
  ].join("\n");
  assert.equal(hasOrphanAuditEvents(body), true);
});

test("hasOrphanAuditEvents returns false when JSON-shaped content is inside a fenced code block", () => {
  const body = [
    "Status: needs-triage",
    "",
    "Example audit event for reference:",
    "",
    "```json",
    '{"event_id":"1","event_type":"transition","actor_type":"orchestrator","timestamp":"2026-09-17T00:00:00Z"}',
    "```",
    "",
  ].join("\n");
  assert.equal(hasOrphanAuditEvents(body), false);
});

test("hasOrphanAuditEvents detects a body that is solely a multi-line audit-event JSON object", () => {
  const body = [
    "{",
    '  "event_id": "1",',
    '  "event_type": "transition",',
    '  "actor_type": "orchestrator",',
    '  "timestamp": "2026-09-17T00:00:00Z"',
    "}",
  ].join("\n");
  assert.equal(hasOrphanAuditEvents(body), true);
});

test("classifyIntake refuses with intake.already_in_flight when ## Audit heading has at least one event line", () => {
  const body = [
    "Status: needs-triage",
    "",
    "Body text",
    "",
    "## Audit",
    '{"event_id":"1","ticket_id":"01","event_type":"transition","transition_id":"T02","from_state":"needs-triage","to_state":"ready-to-spec","actor_type":"agent","actor_id":"dsf-triage","operation_id":"","reason":"triaged","evidence_refs":[],"timestamp":"2026-09-17T12:00:00.000Z"}',
    "",
  ].join("\n");
  const result = classifyIntake(body);
  assert.equal(result.kind, "refusal");
  assert.equal(result.reason, "intake.already_in_flight");
});

test("classifyIntake refuses with intake.not_a_dsf_ticket when the body has all three wayfinder signatures and no ## Audit heading", () => {
  const body = [
    "Type: research",
    "Status: claimed",
    "Blocked by: 01, 02",
    "",
    "# Question",
    "What do we think about X?",
    "",
  ].join("\n");
  const result = classifyIntake(body);
  assert.equal(result.kind, "refusal");
  assert.equal(result.reason, "intake.not_a_dsf_ticket");
});

test("classifyIntake refuses with intake.audit_heading_missing when the body has audit-event JSON but no ## Audit heading", () => {
  const body = [
    "Status: needs-triage",
    "",
    "Some ticket body",
    "",
    '{"event_id":"1","event_type":"transition","actor_type":"orchestrator","timestamp":"2026-09-17T00:00:00Z"}',
    "",
  ].join("\n");
  const result = classifyIntake(body);
  assert.equal(result.kind, "refusal");
  assert.equal(result.reason, "intake.audit_heading_missing");
});

test("classifyIntake refuses with intake.not_a_dsf_ticket when the body is solely a multi-line audit-event JSON object", () => {
  const body = [
    "{",
    '  "event_id": "1",',
    '  "event_type": "transition",',
    '  "actor_type": "orchestrator",',
    '  "timestamp": "2026-09-17T00:00:00Z"',
    "}",
  ].join("\n");
  const result = classifyIntake(body);
  assert.equal(result.kind, "refusal");
  assert.equal(result.reason, "intake.not_a_dsf_ticket");
});

test("classifyIntake refuses with intake.not_a_dsf_ticket when ## Audit has an event but Status: is a wayfinder value", () => {
  const body = [
    "Type: research",
    "Status: claimed",
    "Blocked by: 01, 02",
    "",
    "# Question",
    "What do we think about X?",
    "",
    "## Audit",
    '{"event_id":"1","ticket_id":"01","event_type":"transition","transition_id":"T02","from_state":"needs-triage","to_state":"ready-to-spec","actor_type":"agent","actor_id":"dsf-triage","operation_id":"","reason":"triaged","evidence_refs":[],"timestamp":"2026-09-17T12:00:00.000Z"}',
    "",
  ].join("\n");
  const result = classifyIntake(body);
  assert.equal(result.kind, "refusal");
  assert.equal(result.reason, "intake.not_a_dsf_ticket");
});

test("classifyIntake refuses with intake.not_a_dsf_ticket when a wayfinder body carries an orphan audit-event JSON line", () => {
  const body = [
    "Type: research",
    "Status: claimed",
    "Blocked by: 01, 02",
    "",
    "# Question",
    "What do we think about X?",
    "",
    '{"event_id":"1","ticket_id":"01","event_type":"transition","transition_id":"T02","from_state":"needs-triage","to_state":"ready-to-spec","actor_type":"agent","actor_id":"dsf-triage","operation_id":"","reason":"triaged","evidence_refs":[],"timestamp":"2026-09-17T12:00:00.000Z"}',
    "",
  ].join("\n");
  const result = classifyIntake(body);
  assert.equal(result.kind, "refusal");
  assert.equal(result.reason, "intake.not_a_dsf_ticket");
});

test("classifyIntake refuses with intake.not_a_dsf_ticket when an audit event line is not a fully valid DSF event", () => {
  const body = [
    "Status: needs-triage",
    "",
    "Body text",
    "",
    "## Audit",
    '{"event_id":"1","event_type":"transition","actor_type":"orchestrator","timestamp":"2026-09-17T00:00:00Z"}',
    "",
  ].join("\n");
  const result = classifyIntake(body);
  assert.equal(result.kind, "refusal");
  assert.equal(result.reason, "intake.not_a_dsf_ticket");
});

test("intakeAuditEvent returns a note event with the orchestrator actor, formatted reason, and identity in evidence_refs", () => {
  const ev = intakeAuditEvent({
    kind: "github",
    ticketId: "owner/repo#42",
    sourceIdentity: "owner/repo#42",
  });
  assert.equal(ev.event_type, "note");
  assert.equal(ev.actor_type, "orchestrator");
  assert.equal(ev.actor_id, "dsf-orchestrator");
  assert.equal(ev.reason, "intake normalized: github (owner/repo#42)");
  assert.equal(ev.evidence_refs.length, 1);
  assert.equal(ev.evidence_refs[0]?.artifact_id, "owner/repo#42");
  assert.equal(ev.ticket_id, "owner/repo#42");
});

test("resolveMirrorPath returns the identity verbatim and the parent directory for Local Markdown kind", () => {
  const result = resolveMirrorPath({
    kind: "local",
    identity: ".scratch/foo/issues/01-foo.md",
    featureSlug: "foo",
    nextNN: "01",
  });
  assert.equal(result.mirrorPath, ".scratch/foo/issues/01-foo.md");
  assert.equal(result.candidateDir, ".scratch/foo/issues");
});

test("resolveMirrorPath for github renders the mirror path with a kebab-cased slug from the title", () => {
  const result = resolveMirrorPath({
    kind: "github",
    identity: "owner/repo#42",
    featureSlug: "foo",
    nextNN: "01",
    title: "Add dark mode toggle",
  });
  assert.equal(
    result.mirrorPath,
    ".scratch/foo/mirrors/01-add-dark-mode-toggle.md",
  );
  assert.equal(result.candidateDir, ".scratch/foo/mirrors");
});

test("intake normalizes a free-form Local Markdown body: rewrites Status to needs-triage, appends ## Audit, writes once, appends the intake audit event", async () => {
  const writes: Array<{ path: string; content: string }> = [];
  const audits: Array<{ path: string; event: unknown }> = [];
  const result = await intake({
    featureSlug: "foo",
    identity: ".scratch/foo/issues/01-bar.md",
    kind: "local",
    fetch: async () => ({
      body: "Body text without status.",
      sourceIdentity: ".scratch/foo/issues/01-bar.md",
    }),
    writeMirror: async (path, content) => {
      writes.push({ path, content });
    },
    appendAudit: async (path, event) => {
      audits.push({ path, event });
    },
  });
  assert.equal(result.kind, "ready");
  if (result.kind !== "ready") return;
  assert.equal(result.case, "D");
  assert.equal(result.mirrorPath, ".scratch/foo/issues/01-bar.md");
  assert.equal(writes.length, 1);
  const written = writes[0]?.content ?? "";
  assert.ok(
    written.startsWith("Status: needs-triage"),
    "first non-blank line should be `Status: needs-triage`",
  );
  assert.ok(written.includes("## Audit"), "should append `## Audit` heading");
  assert.ok(
    written.includes("Body text without status."),
    "should preserve the body",
  );
  assert.equal(audits.length, 1);
  assert.equal(audits[0]?.path, ".scratch/foo/issues/01-bar.md");
});

test("intake case B preserves the body and rewrites the first non-blank line to Status: needs-triage", async () => {
  const writes: Array<{ path: string; content: string }> = [];
  const result = await intake({
    featureSlug: "foo",
    identity: ".scratch/foo/issues/01-bar.md",
    kind: "local",
    fetch: async () => ({
      body: [
        "Some prior header",
        "",
        "Body text",
        "",
        "## Audit",
        "",
      ].join("\n"),
      sourceIdentity: ".scratch/foo/issues/01-bar.md",
    }),
    writeMirror: async (path, content) => {
      writes.push({ path, content });
    },
    appendAudit: async () => {},
  });
  assert.equal(result.kind, "ready");
  if (result.kind !== "ready") return;
  assert.equal(result.case, "B");
  assert.equal(writes.length, 1);
  const written = writes[0]?.content ?? "";
  assert.ok(
    written.includes("Status: needs-triage"),
    "should rewrite the first non-blank line",
  );
  assert.ok(
    !written.includes("Some prior header"),
    "should overwrite the prior header text",
  );
  assert.ok(written.includes("Body text"), "should preserve the body");
  assert.ok(written.includes("## Audit"), "should preserve the existing heading");
});

test("intake refuses with intake.not_a_dsf_ticket for a wayfinder body and never writes", async () => {
  const writes: Array<{ path: string; content: string }> = [];
  const audits: Array<{ path: string; event: unknown }> = [];
  const result = await intake({
    featureSlug: "foo",
    identity: ".scratch/foo/issues/01-bar.md",
    kind: "local",
    fetch: async () => ({
      body: [
        "Type: research",
        "Status: claimed",
        "Blocked by: 01, 02",
        "",
        "# Question",
        "What do we think about X?",
        "",
      ].join("\n"),
      sourceIdentity: ".scratch/foo/issues/01-bar.md",
    }),
    writeMirror: async (path, content) => {
      writes.push({ path, content });
    },
    appendAudit: async (path, event) => {
      audits.push({ path, event });
    },
  });
  assert.equal(result.kind, "refusal");
  assert.equal(result.reason, "intake.not_a_dsf_ticket");
  assert.equal(writes.length, 0, "refusal must not write the mirror");
  assert.equal(audits.length, 0, "refusal must not append an audit event");
});
